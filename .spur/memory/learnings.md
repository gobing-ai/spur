Captured to `.spur/run/wrapup-learnings.md`. Learnings from task **0425** (ADR-044 implementation: workflow terminal failure status + run-scoped artifacts), grouped by date (2026-08-04) and task WBS, grounded in `0425-verdict.json` and `0425-verify-answer.txt`:

# Working learnings

## 2026-08-04

### 0425 — Workflow terminal failure is a run status; shared run artifacts are run-scoped (ADR-044)

Sources: `.spur/run/0425-verdict.json`, `0425-verify-answer.txt`; task implements ADR-044 (feature D).

#### Conventions

- **Failure classification is workflow configuration, not driver logic.** The workflow schema partitions terminal states into success (`terminalStates`) and failure (`failureStates`) sets (apps/cli/schemas/state-machine-workflow.schema.json, engine config schema). `failureStates` is validated as a subset of `terminalStates`. This replaced the per-`failed`-state `onEnter` shell-hop approach — a declarative schema seam beats a shell hop in ten YAML files.
- **Reader contract is explicit and documented.** Read a run as `status === 'done' AND finalState === <expected>`; never trust the process exit code alone. Recorded in `plugins/sp/skills/spur-cli/references/workflows.md` and `operations.md` so every consumer (batch drivers, CI wrappers, `&&` chains) reads the same rule.
- **Run-scoped artifacts use `${vars.__runId}`.** `__runId` is already injected by `WorkflowAppService.run()` and survives pause/resume via the effective-vars snapshot — so run-scoping needed no new plumbing, only a declared `__runId: ""` var per workflow and path rewrites (basic.yaml, idea-pipeline.yaml).
- **Docs pointer over restated shapes.** The runId glob + `spur workflow trace` guidance lives in `docs/help/cmd_workflow.md`; the reader contract lives in the spur-cli reference. No duplication.

#### Errors fixed

- **Silent-success hazard:** a pipeline routing to its declared `failed` state reported `status: "done"`, `finalState: "failed"`, and the CLI exited **0**. An orchestrator could not tell "pipeline succeeded" from "pipeline diagnosed its own failure and stopped cleanly". Fixed by driving failure terminals through `lifecycle.fail()` so status, the persisted run row, the `workflow.run.failed` event, and the process exit code all agree; CLI exits 1 unless done.
- **Cross-run artifact collision:** fixed paths under `.spur/run/` (e.g. `basic-gate.status`, `basic-fix-attempt`, the `idea-*` set) were singleton-only — two concurrent runs of one workflow shared one status file and one attempt counter, so one run's red gate could satisfy another's PASS guard. Fixed by `${__runId}`-scoping; the `idea-archive` fixed-path artifact was removed.
- **No-regression on legacy workflows:** workflows without a declared `failureStates` must be unaffected — guarded by subset validation and a legacy smoke (`done`/`failed` still correct).

#### Patterns

- **Declarative terminal outcome instead of exit-code plumbing.** A schema field is the reviewable, reversible seam; the driver's `terminal.has(current.id) → lifecycle.done` gained a `lifecycle.fail` counterpart for failure terminals.
- **Evidence rule held:** every behavioral AC carried `test` or `command` evidence (fail-term smoke `exit=1`, legacy smoke, wrapup `tasks=[] → skipped done exit=0`, concurrent-isolation test at workflow.test.ts:399); 10/10 workflows still validate after the schema change.
- **Golden-path smokes:** fail-term + legacy + wrapup-empty smokes exercise the three terminal classes in one pass.

#### Gotchas

- **`__runId`-scoping holds only when `__runId` is injected.** SECUA P3 flagged empty-`__runId` bare-engine paths: a run launched outside `WorkflowAppService` (bare engine) resolves paths to a literal `__runId` directory. Follow-up if bare-engine runs are a supported surface.
- **AC title drift (advisory, P4):** a feature scenario title and its task AC reference drifted — the title is the traceability identity key; keep task AC titles byte-identical to the feature scenario.
- **Verify anchors name the subject, not just exist.** The stale-anchor discipline (constitution §8, 2026-07-19) applied: each cited `file:line` was re-read to confirm it names the requirement's subject before writing MET — never cite a line that merely exists.
- **wrapup is exempt from `failureStates`.** The wrapup workflow declares no failure states; an empty wrapup run must still reach `skipped`/`done` cleanly, not be misread as a failure.

Note: the task file itself (`docs/tasks/0425_*.md`) is absent from the working tree (archived post-done); learnings were extracted from the authoritative run artifacts (`0425-verdict.json`, `0425-verify-answer.txt`), which record the verified R1–R6 and SECUA findings.
Write was declined at the permission prompt. Here's the deliverable as raw markdown (no fences) — the file write to `.spur/run/wrapup-learnings.md` is pending your approval; the content below is ready to capture.

---

Captured to `.spur/run/wrapup-learnings.md`. Learnings from tasks **0426–0430** (feature D2 / ADR-045 — all-in-one per-run workflow run log), grouped by date (2026-08-04) and task WBS, grounded in each task's Solution/Testing/Review sections:

# Working learnings

## 2026-08-04

### 0426 — Consolidated all-in-one per-run workflow run log sink (feature D2 / ADR-045)

Sources: `docs/tasks3/0426_*.md` (Design/Solution/Testing/Review); code in the working tree (`packages/app/src/observability/workflow-run-log-sink.ts`).

#### Conventions

- **Reuse the redaction + rendering seams; never build parallel ones.** Event payloads are already redacted at the bus seam (`[prompt N chars]` / `[shell command redacted]` / `[REDACTED]`); progress lines reuse `renderStepLine(event, { detail: 'full', showRunId: true })` so the log matches the human renderer; agent chunks keep the old `[ts] stream: chunk` contract. No new prompt or shell text ever enters the log (R10 test-guarded).
- **Repointing an artifact is a compatibility decision, not a refactor.** Consumers were checked before repointing: `outputArtifactForRun`/`traceRun` → `.spur/run/<RUNID>.log`, and the timed-out-implement runbook references only `<RUNID>-STEP-partial.md` (not `-output.log`) — so no runbook change was needed.

#### Errors fixed

- **`--async` narration discarded:** the detached nohup worker points std streams at `/dev/null`, so the run's narration vanished in exactly the mode operators most need to watch. Fixed by the in-process sink — see Pattern 1.

#### Patterns

- **Single file, in-process sink, `finally`-closed.** Built in the CLI run path where the bus/runId/plan live; closed in the run's `finally`. The `--async` worker re-enters the *same synchronous path* (`SPUR_ASYNC_WORKER=1` → `workflow run --run-id`), so the log is written in-process independent of the nohup redirect — zero new plumbing for the async case.
- **Bounds + best-effort inherited from existing config.** `agent.output` max-bytes (default 1 MiB) / max-lines (unbounded), visible truncation marker — never a silent cut; an unwritable `.spur/run/` degrades the log, never the run (R8/R12).
- **Duplicate `run.started` guard** so header + plan preview are written exactly once.

#### Gotchas

- **The sync-FD allowlist must be repointed in the same change.** `config/rules/strict/runtime-boundaries.yaml` gates all sync FS usage; moving the module (run-output-sink.ts → workflow-run-log-sink.ts) without repointing the allowlist entry breaks the strict rule.
- **Durable disk boundary deserves belt-and-braces (P3, accepted).** The sink writes `event.chunk` verbatim, relying solely on upstream `redactAndBound`; a future agent-service change emitting a raw chunk would leak into the persisted log undetected — re-bounding at the sink was suggested as defense-in-depth, non-blocking.

### 0427 — `run --no-log` opt-out and retain-by-default (feature D2 / ADR-045)

Sources: `docs/tasks3/0427_*.md` (Design/Solution/Testing/Review); `apps/cli/src/commands/workflow.ts`.

#### Conventions

- **ADR-038 parity is a same-change obligation.** Every shipped flag updates `plugins/sp/skills/spur-cli/references/workflows.md` (signature + flag table) in the same commit; verified by `spur-cli-parity.test.ts`.
- **Design-conformance deviations are documented, not hidden.** The design draft assumed `options.noLog`; implementation exposes `options.log` — recorded as CHANGED in Solution and PASS-acceptable.

#### Errors fixed

- **Commander negated-flag semantics:** `--no-log` maps to `options.log` (default `true`, `false` when passed) — **not** `options.noLog` as the design assumed. Gate on `options.log === false`. Non-obvious to readers: comment it at the gate and in the Solution.
- **NPE on opt-out:** `runLog?.close()` in `finally` — the sink is absent under `--no-log`.

#### Patterns

- **Conditional construction beats a null-object sink.** Leave `runLog` undefined when opted out: no fd opened, no file written, no empty files, no maintenance surface.
- **Flag propagation to the detached `--async` worker mirrors `--trace-file`** — same spawn arm, same push shape, and the test spies `NodeProcessExecutor.prototype.run` argv to assert propagation end-to-end.
- **Golden-path triples:** default-retains, `--no-log`-writes-none, async-propagates — three tests pin the polarity.

#### Gotchas

- **Retention is a no-op under opt-out** — no file means nothing for 0429's policy to reclaim; keep the two surfaces decoupled.
- **Polarity is operator-settled:** retain-by-default was explicitly overridden over delete-by-default (D2 Notes). Don't reintroduce `--keep-log` or a config key for the opposite polarity.

### 0428 — `trace --follow --output` log-streaming source (feature D2 / ADR-045)

Sources: `docs/tasks3/0428_*.md` (Design/Solution/Testing/Review); `apps/cli/src/commands/workflow.ts`.

#### Conventions

- **Distinct source, never interleave.** `--output` branches to `followRunLog` and skips `followTrace` entirely; DB timeline and log stream never mix.
- **Validation mirrors the sibling contract:** `--output` requires `--follow` + run-id; rejects `--json` — the same human-stream rule `--follow` already has.
- **Match the sibling's exit code over the design doc.** Design said exit 2; implementation used exit 1 to match `--follow`. Documented CHANGED, PASS-acceptable.

#### Patterns

- **Offset-based tail with line buffering.** `readRunLogChunk` reads only complete lines since the last offset and holds back a trailing partial line until a newline lands — no mid-chunk partial flushes, blank separator lines preserved. Read-only; never writes the log.
- **Best-effort missing-log.** If the file never appears (run started with `--no-log`), poll until terminal status, then print a clear message instead of hanging forever. "Run not found" is swallowed inside the follow window, rethrown after — the retry window mirrors `followTrace`.

#### Gotchas

- **Review P4s (accepted, non-blocking):** trailing partial line is not drained at terminal exit (theoretical — the sink always terminates lines with `\n`); `runId` interpolated into the log path without sanitization (`../` runId → arbitrary `.log` under cwd; read-only, same-user, local); `.spur/run` + `*.log` path composition duplicated across follower and sink — shared-helper candidate.
- **Rejected FSEvents/inotify:** overkill; the existing `--poll` interval is portable and sufficient. No new `monitor` verb — operator-settled; a plain tail -f caps the marginal value.

### 0429 — `clean` run-log retention (feature D2 / ADR-045)

Sources: `docs/tasks3/0429_*.md` (Design/Solution/Testing/Review); `packages/config/src/index.ts`, `packages/app/src/services/workflow-service.ts`.

#### Conventions

- **Never overload units across scopes.** `--older-than` stays **minutes** (stale-run finalization, one-shot); `workflow.logRetentionDays` is **days** (retention policy). Config units = days, flag units = minutes; they are never cross-applied.
- **Extend the existing housekeeping verb, don't add `clean-logs`.** Default `spur workflow clean` runs **both** scopes so it stays the housekeeping one-liner; `--logs` scopes to reclamation only.
- **`workflow:` (singular) vs `workflows:` (plural) key adjacency is deliberate** — documented; reviewers will ask.

#### Patterns

- **Degrade-to-defaults seam:** `resolveWorkflowLogRetentionDays` follows the `resolveOutputLogConfig` pattern — any config failure → 30-day default, never fails the verb.
- **Best-effort deletes:** one file's permission error never aborts the rest; failures reported in the result + stderr. Missing run dir is a no-op.
- **mtime + retention is the only gate — never glob-delete without it** (would wipe active runs' logs). Age-only gate means a still-running run with an old mtime is reclaimable: rare, accepted under policy.
- **JSON is additive:** `{ ...cleanResult, logs: { retentionDays, dryRun, reclaimed, failures } }`, or the reclamation object alone under `--logs`.

#### Errors fixed

- **Misplaced JSDoc (P3, review-found):** inserting the 0429 resolver *before* the documented `resolveOutputLogConfig` left 0426's doc block dangling above the wrong function and the original undocumented. When inserting adjacent to a documented function, check which function the doc comment now attaches to.

#### Gotchas

- **Dir-level failure is silent (P4, accepted):** a `readDir` error on `.spur/run` is swallowed as a no-op, so the CLI prints "No retained run logs older than 30d." — reads as success. Per-file failures are reported; the dir failure is not.
- **CLI tests must pin temp cwds:** the verb now scans the real filesystem; unpinned tests would read the developer's own `.spur/run`.

### 0430 — Run-log observability doc sync (feature D2 / ADR-045)

Sources: `docs/tasks3/0430_*.md` (Design/Solution/Testing/Review); `docs/design/workflow-run-log.md`, `docs/04_DESIGN.md`.

#### Conventions

- **Ship-then-sync:** diff the design doc against the **live CLI** (`spur workflow run|trace|clean --help`) after code lands — never against the design's own claims. Signatures transcribed from code registrations (constitution §6.5), never recalled.
- **Authority order on repair:** satellite detail first (`docs/design/workflow-run-log.md`), then `04` index + signatures, then ADR-045 / `03 §6.1` consistency pass only if drift found; never re-author ADR rationale.
- **Corpus is CLI-gated:** `.claude/settings.json` write-guard excludes `docs/tasks*` / `docs/features*`; feature status via `spur feature sync`/`advance`, auto-gen tables via `spur feature refresh`.
- **Doc-sync is a scheduled meta task (T8):** per-task same-change covers only the spur-cli reference; the cross-cutting design/04/05 surface is a batch-closing item, not left to memory.

#### Patterns

- **ADR-038 parity is executable:** `spur-cli-parity.test.ts` (14/14) asserts the spur-cli reference matches live flags — run it after every flag-shipping batch instead of eyeballing the doc.

#### Gotchas

- **Auto-gen artifacts lie transiently:** the feature tasks table + `status: done` can show a task done while it is `wip` (reopened for review) — a review-cycle artifact that heals on the next `spur feature refresh`, not real drift.
- **Post-ship docs keep pre-ship vocabulary:** "subsumes the **current** `RunOutputSink`" survived into a doc marked `built` after 0426 removed the symbol (the code's own comments mirror the idiom). When a symbol is removed, grep derived docs *and comments* for its present-tense references in the same change (constitution §6.4 rule 4 lesson).
- **Snapshot tables read as claims:** a "Reads today" audit column describing the pre-D2 `<RUNID>-output.log` is correct for its purpose but misreadable post-ship — label the snapshot as historical.

---

File write declined — say "approve" to capture this to `.spur/run/wrapup-learnings.md` (appended after the 0425 entry, matching its format).

## 2026-08-05 — 0436 (spur-dev pipeline performance)

#### Conventions

- **Env-var shell refs don't re-parse operators.** `( $qualityGateCmd )` in `/bin/sh -c` word-splits the var; `&&` becomes a literal arg, so a multi-command gate (`bun run autofix && bun run spur-check`) breaks with TS5112. Use `( sh -c "$qualityGateCmd" )` to re-parse the command string (task-pipeline.yaml test/test-recheck) — prefer `sh -c` over `eval` for the same multi-command effect. `qualityGateCmd` is trusted pipeline config only; never interpolate untrusted input into it. Regression introduced by task 0432's env-handoff rewrite of `${vars.X}` → `$X`.

#### Gotchas

- **`spur workflow continue --yes` ≠ injecting the HITL answer.** `--yes` only skips the CLI confirm; use `--answer yes` to set the persisted `__hitlAnswer`, else the approve guard treats empty answer as rejection → `failed`.
- **Review section must carry a populated `| P# |` table row** for `spur task check` L3 to pass (precheck guard). Prose SECUA findings alone fail `hasPopulatedPriorityTable`; add a `| P3 | … |` row.

## 2026-08-08 — E1 batch (0455, 0457, 0463–0471, 0474)

#### Conventions

- **DD-09 orphan-scenario resolution: carry, don't create.** When a feature's scenarios aren't covered by linked task AC sections, add the destination scenario titles (bare, no R-prefix) to the tasks that already genuinely deliver them — following the 0466 pattern (`# Carried verbatim from feature E1's AC for DD-09 coverage`). One task may carry several scenarios. The normalized-title matcher in `feature-check.ts:464-489` strips `R<n> —` from feature scenarios and compares against task AC scenario titles.
- **Verdict artifact MET rows must reference carried scenario titles.** After carrying a scenario into a task's AC section, the corresponding `.spur/run/<wbs>-verdict.json` must have an `acceptanceCriteria` MET row whose `id` normalizes to the same value as the feature scenario title (via `rowMatchesScenario` at `feature-check.ts:912-924`). Adding scenarios to AC without updating verdicts produces `L4.scenario-unverified` warnings.
- **External anchors convention for cross-package work.** When implementation spans `~/xprojects/ts-libs/` and the Spur monorepo, cite the external package + symbol (e.g., `llm-jsonl-importer types.ts — splitConfig`) per the convention established in 0455 and followed throughout E1.
- **`--source all` fan-out with per-source failure isolation.** History import fans out across all sources; per-source failures are isolated (one failing source doesn't abort the others). Empty sources report distinguishable from total failure. Ad-hoc `--file <path>` targets one session.

#### Gotchas

- **`bun link` does not enqueue `prepare` hooks.** Bun only runs `prepare` for `Git | Github | Root` and `Workspace` resolution tags, never for `Symlink` (which `bun link` produces). A ts-libs source edit can silently appear as "my edit did nothing" because `dist/` isn't regenerated. Guard with `bun run --filter <pkg> build` after `bun link`, not a `prepare` hook (task 0468, 77 minutes lost).
- **`@ts-nocheck` hides errors across an entire package.** A package-wide `@ts-nocheck` in `ts-llm-jsonl-importer` masked multiple type errors. Removing it and running `tsc --noEmit` is the only reliable way to surface them (task 0468).
- **Source-conversion changes the ETL table.** Converting a built-in source to a custom mapper moves rows from `history_etl_<source>` to `history_message`/`history_tool_call`. Any test asserting generic ETL behavior must account for the table change (task 0468 R3).
- **`spur workflow run` with `agent.run` steps dispatches external CLIs.** The `wrapup-pipeline.yaml` uses `agent.run` which spawns external agent processes (Claude Code, Codex, etc.). These can timeout in an orchestrating session. When the workflow stalls on `agent.run`, execute the pipeline stages inline as the agent instead.
- **Feature transition guard runs in text mode where L4 warnings render as `[ERR]`.** Even when `spur feature check E1 --json` returns `pass: true` with only warning-level findings, the shell guard for `spur feature update E1 done` runs in text mode where L4 warnings render as `[ERR]` → FAIL. All findings (including warnings) must be cleared before the guard passes.
- **Never-fabricate convention: `n/a` not `0`.** In history reports, unmeasured durations (`durationUnmeasured === calls`) render as `n/a`, never `0`. Same convention as `formatRatio` for unavailable cache-hit ratios. Together: unavailable is never rendered as zero (task 0469 R5).

#### Patterns

- **Versioned artifact as contract.** `spur history analyze` writes a JSON artifact with `schemaVersion`; `spur history report` asserts `schemaVersion` matches `HISTORY_ARTIFACT_SCHEMA_VERSION` before rendering. A mismatch refuses the artifact with a clear message — no silent downgrade. The artifact is a versioned contract, not ad-hoc JSON (tasks 0474, 0469).
- **Daily pipeline as single run-once invocation.** `spur history daily`: import-all → analyze → write artifact → prune (90-day retention). Scheduled via external launchd plist, not an embedded scheduler. History `.*` events emitted to the event ledger for observability. Pre-logging failures captured by routing launchd stdout/stderr to `.spur/logs/` (tasks 0470, 0471).
- **SQL aggregation over load-all+JS.** `spur history analyze` uses SQL `GROUP BY` and `HAVING` queries (`forensic-query.ts`) instead of loading every ETL record into memory. Every query carries a `GROUP BY` or `LIMIT` — a benchmark passing on a small fixture proves nothing about a 600k-row corpus (task 0474).
- **Four detection layers, no single sole signal.** Artifact freshness, ledger events, per-source coverage status, and launchd error log — designed so no single layer is the sole signal for nightly failure detection (task 0471 R5, 0464 R8).
Captured to `.spur/run/wrapup-learnings.md`. Preserved the existing 0481 entry and appended 0480 + 0482 (both 2026-08-08) in the same grouped format — `## date — task WBS (title)` with `### Conventions/patterns` and `### Errors fixed / gotchas`.

Key learnings extracted per task:

**0480 — SSOT for `--agent` contract**

- One SSOT or drift is the default (8+ files restated the value table); a parity gate is what keeps an SSOT an SSOT (R1 without R8 decays at next ADR).
- "Declared impossible" ≠ impossible — host-agent detection was implemented twice in hooks while a test rationale recorded it absent.
- A shipped reference contradicted the code (`execution-batch.md:223` said `auto` detects the runtime; `resolveAgentAuto` does no detection).
- Freeze behavior when the real fix needs an ADR, so cleanup lands without blocking on a decision.

**0482 — E1 batch waste**

- A pin chooses where a run *starts*, not whether it may *recover* — pinned executor silently set `maxEscalations=0`, severing the 0407 tier-fallback ladder.
- The proof must exercise the mode production actually uses; 0407's `agent:'auto'` test passed with the path severed.
- Preflight can't see the wall — doctor degrades to `usable · auth:no · model:unknown` and the dominant burn consumed quota mid-run.
- Read the script before blaming it (size precheck already honored `--spur-bin`; the YAML just omitted it).
- Handoffs must point at the dead agent's transcript (`.spur/run/<runId>/agent-sessions/<executor>/`).
- Every executor can exhaust; guidance is "survivable", not "pin away".
Captured to `.spur/run/wrapup-learnings.md`.

Extracted 0487's learnings from its full task body (the post-mortem of 0486), grouped under `## 2026-08-09 — 0487` with `### Conventions / patterns` and `### Errors fixed / gotchas` sections, plus a key-evidence block. Preserved the existing 0480/0481/0482 bullets under their own date/WBS headers.

Core learnings:

- **Conventions:** one writer per working tree (git worktree isolation); commit per task (pre-launch warning, never block); agent var precedence `implementAgent` > `agent` > `agent.default` > YAML; size precheck uses default caps (raising `maxImplementReqs` doesn't make flash finish); unknown tier ⇒ `standard`; doctor `tier` is the *support* tier, not capability tier.
- **Errors fixed:** implement stage didn't scope to target WBS (dominant S0 — sibling committed-but-`todo` 0485 pulled in, reverted 4+ times); unauth `agent.default` isn't a precheck failure; `--vars '{"agent":...}'` never reached the implement hop; parallel-session collision mis-read as regression; `extractReviewSectionBody` literal-`Z` lookahead truncation; prose severity `P1 (blocker)` rejected; `--force-done` from `todo` denied.

`0487` was absent from the prior file (it only held 0480–0482), so no duplicate.
Captured to `.spur/run/wrapup-learnings.md`.

## 2026-08-10 — 0502

### Conventions / patterns

- **ADR-051 noun discipline: a flag on an existing verb beats a new first-layer noun.** The corpus sweep became `spur task check --corpus` (not `spur corpus check`) — the rejected one-gate `corpus` noun; `task check` already sweeps the full corpus when no WBS is given (`apps/cli/src/commands/task.ts`). First layer = nouns grouping similar actions; verbs/flags are the expansion mechanism.
- **Apps are thin transports (ADR-021).** Sweep + two-sided baseline reconciliation live in a `packages/app` service (`runCorpusCheck(cwd, since?)`), not the CLI transport and not `scripts/`; the CLI verb is a thin flag/output adapter.
- **Move-and-delete, never wrap/delegate.** Two surfaces for one gate is the defect being fixed — the spur-dev `corpus-check` command was removed outright, not kept as a compatibility wrapper; no parallel copies survive the transition.
- **Kill the CLI self-spawn.** The old `sweep()` shelled out to `bun run apps/cli/src/index.ts …`; the promoted service calls `task-check.ts`/`feature-check.ts` in-process.
- **Frozen names contract.** Design pinned exact file/export/type/flag names (`runCorpusCheck`, `CorpusCheckResult = {observed, baselined, newErrors, staleEntries, ok}`, `key()`, JSON keys) — implement exactly, don't rename.
- **Baseline semantics + format frozen (ADR-050/T10).** Two-sided: a new error fails AND a stale baseline entry fails; unparseable sweep is a hard failure (never "no errors"). `config/corpus-baseline.json` schema untouched.
- **Port compliance on the move into app layer:** `node:fs` direct IO → ts-runtime `FileSystem` seam; `Bun.spawnSync` git helper → `ProcessExecutor.run` (sync tree readers converted async); hardcoded planning folders → `resolvePlanningFolders`; `console.log` report dropped.

### Errors fixed

- **Unresolved `--since` refs silently skipped the fog check.** The port dropped the spur-dev-era console report, so an unresolvable ref produced no visible diagnostic. Fixed: CLI emits a SKIPPED reason on stderr (human + JSON, exit 0 — original semantics).
- **`--since` misuse wasn't loud.** Missing value → commander usage error (non-zero, names `--since`); flag-like value (`--since --json`) → exit 2 + usage message (R3 fail-loud).
- **Concurrent DB-lock collision.** `spur-check-new`'s rule-gate intermittently collided with the operator's concurrent `spur history import` DB lock; re-run to green after it finished — not a code regression.

### Gotchas

- **Verify evidence-type whitelist is strict.** The `--corpus` verdict check flagged `ac-row-dropped`: 8 AC rows used unrecognised evidence types (`live run`, `grep`, `CLI tests`, `git diff`, `task file`). Only `test` / `command` / `static-ref` are accepted — phrase AC evidence as an accepted type.
- **Baseline path resolution must use project root, not bare `process.cwd()` of the caller.** Covered by a nested-cwd test (T2).
- **Design-frozen scope is a deliberate boundary, not a missing abstraction.** Review P1 flagged that `structuralSweep()` validates only the active task folder; broadening to all configured folders would surface 404 legacy ratchet-drift errors and force a massive baseline reconciliation (T10) — tracked as follow-up, out of scope.
- **Selective staging for unrelated tree changes.** Unrelated concurrent work (`history-service.ts`, executor config) shared the working tree; excluded from 0502's commit via selective staging. One writer per tree / commit per task.

Key evidence: real repo `spur task check --corpus` → 2 observed / 2 baselined / 0 new / 0 stale, exit 0; injected unbaselined fixture error exits 1; `bun run lint` / `test` / `build` / `spur-check-new` all exit 0. Service tests 30/30 green (new-error, stale-entry, unparseable-sweep, nested-cwd, fog decision table).
Captured to `.spur/run/wrapup-learnings.md`.

## 2026-08-10 — 0505

### Conventions / patterns

- **Real-data history validation must use a source-local binary.** Invoke `bun run apps/cli/src/index.ts …` (or the built `apps/cli/spur.js`) directly; a bare global `spur` silently runs stale published code. Every invocation prints a provenance header (`binary:` + resolved `@gobing-ai/ts-llm-jsonl-importer@<version>`); record it before dry-run/write, `--json` embeds `provenance`.
- **Lockstep ts-libs release, never links.** When the reconciliation code lives in an unpublished ts-libs commit newer than the tagged package, publish via the sibling repo's operator-controlled `bun run bump-ver <version> --push`, wait for OIDC publication, then update Spur's catalog/lock. Temporary `bun link` or store overlays are not acceptable evidence.
- **Additive projection at the existing seam.** `CoverageEntry.reconciliation?: ReconcileSummary` (`packages/domain/src/analytics/artifact.ts:58`), copied unchanged at `HistoryService.importOneIsolated`/fan-out (`packages/app/src/services/history-service.ts:433-435,582`). No noun, verb, flag, wrapper, or config switch; text output need not grow — the verification consumes `--json`.
- **Real-data verification contract:** target is repository-root `.spur/spur.db` (1.7 GB), never `apps/cli/.spur/spur.db`; baseline counts are evidence, not frozen expectations (histories are live); idempotence means zero *stale reconciliation* on the second pass, not zero new records or unchanged global totals; read-only SQL only — reconciliation must happen through `history import --mode full`.
- **Backup before any destructive write:** SQLite online backup API to `.spur/backups/` with a WAL-quiescence sample (3 s stable size → no active writer), then `PRAGMA integrity_check` the backup itself.

### Errors fixed

- **Implement probe hit the real DB without `--dry-run`** — deleted 1 pre-existing antigravity row+ledger+checkpoint (leftover temp-file junk) and inserted 2 probe rows. Recovered via the frozen pre-probe snapshot (`.spur/run/0505-quarantine/`, integrity ok, totals matched baseline) used to surgically restore all three antigravity tables count-exact; pipeline writes preserved; the later R2 backup became the authoritative recovery point. Lesson logged: any real-data write probe must use `--dry-run` or an explicit dbUrl override.
- **Test gap closed:** P2's "focused mapping/CLI JSON tests" — the app-level mapping test already existed; added the CLI JSON assertion (`apps/cli/tests/commands/history.test.ts`) proving full-mode entries carry `entries[].reconciliation` and incremental omits it.

### Gotchas

- **Exit 2 is not automatically failure.** The seven documented malformed AGY source lines legitimately yield `degraded`/exit 2; only that known class is allowed — any other failed/degraded source blocks the write.
- **Four long-running `spur serve` daemons hold the real DB open** — potential concurrent writers on future real-data runs. Mitigated by WAL-quiescence sampling before the backup; recommended: stop serve daemons or use a dedicated `DATABASE_URL` for future verification passes.
- **Live sources insert fresh records while the verification runs.** Compare per source, not just aggregates: ledger accounting came out exact — 1,581,539 − 196,370 stale + 4,197 fresh (codex 2165, omp 1490, pi 354, agy 188) = 1,389,366 post-write.
- **Prove dry-run is mutation-free** by snapshotting the four history-table counts before and after and requiring them identical.

### Key evidence

- R1–R5 all MET (verdict PASS). Importer `@gobing-ai/ts-llm-jsonl-importer@0.4.25` (contains `b988a64`), catalog `^0.4.25` (`631ceaea`); provenance `binary=apps/cli/src/index.ts importer=0.4.25`.
- Dry-run exit 2 with only agy degraded; reconciliation previews per source (pi 66781/66781/757, claude 49659/49659/226, codex 10807/10807/315, omp 10095/10095/30, grok 39091/39091/25, agy 19936/19936/57, antigravity 1/1/1, gemini/opencode/openclaw 0/0/0).
- Write parity: programmatic `all_parity=true` across 10 sources; second full dry-run: all stale counts 0. Post-write: `PRAGMA integrity_check=ok`, unknown 0, orphan 0 (1,295,980 msg / 93,386 tool / 1,389,366 ledger / 15,857 cp).
- Raw evidence retained under `.spur/run/0505/` (`r2-baseline.txt`, `r3-dryrun.json`, `r4-write.json`, `r4-second-dryrun.json`, `r5-postwrite.txt`); dry-run 46 s / write 71 s on 1.7 GB.
Captured to `.spur/run/wrapup-learnings.md` (appended after the existing 0505 entry; 114 lines total).

Extracted from the three task files (all `done`, verdict PASS, 2026-08-11), grouped by date/WBS:

**0506** — wrap `--agent` selector hop, `--file + --mode full` without `--dry-run` guard, schema-first SQL rule. Conventions: prompt-runtime surfaces pinned by structural tests; surface overrides named pre-dispatch; guard exact unsafe CLI combination before DB access; live `sqlite_schema` introspection with importer as sole authority. Errors fixed: silent subprocess wrap handoff (3 sessions, 7.2 min, $0.11, 3.2M tokens), probe that mutated the real DB, four `no such column` retries.

**0507** — OMP envelope fix at the owning mapper (released `0.4.26`, tag `f817429`), additive assistant-duration fields (schemaVersion stays 1), selected-file force-file history bridge. Errors fixed: released mapper read `raw.*` instead of `raw.message` — wrong roles, event-ID-as-session-ID, dropped duration, zero tool rows. Patterns: ETL-vs-raw signal split, filename-stem session keys, sanitized regressions (structural keys only).

**0508** — inline redefined as host-controlled/native-subagent-first, four-check deterministic eligibility, dual provenance, no post-launch replay. Errors fixed: contradictory prior draft with subjective handoff-cost heuristic; host-only promises across ADR-047 + 7 doc surfaces updated in lockstep.

## 2026-08-11 — task 0510

- **Solution citation is a write-seam concern, not a check-time concern.** The L3 `solution-file-line`
  rule must be enforced at `TaskService.updateSection` (before mutation) via the SAME exported
  predicate the checker uses — otherwise an invalid authored Solution lands on disk and only a later
  lifecycle check rejects it. One predicate (`hasSolutionFileLineCitation`) prevents write-time /
  check-time drift.
- **Bun's `coverageThreshold` is per-file, not aggregate** (oven-sh/bun#17028). Importing a
  previously-unimported script module into a test drags it into the coverage report, and a
  low-coverage module fails the run silently (exit 1, no message). Cover script modules fully or
  keep them out of test imports. In ts-libs this meant full `bumpVersion`/`dropTags`/`publishPackages`
  coverage via `mock.module` (workspace + npm seams) plus scripted spawn — the injectable
  `spawn`/`sleep` parameters mirror the module's existing `npmViewVersion(..., spawn?)` pattern.
- **`mock.module` in bun:test** intercepts relative module imports if registered before the import
  statement in the same file, with `import { mock } from 'bun:test'` (not a global).
- **Order-based fake spawn beats matcher-based.** A matcher `routes.find` spawn replays the same
  canned output for every identical call; a consuming scripted spawn matches exact command order and
  fails loudly on mismatch — necessary for bounded-lookup tests where `gh run list` repeats 3-5x.
- **Markdown table cells can carry abbreviated `path:line` anchors.** After a full path is named once
  in a sentence, an abbreviated re-reference (`execution-batch.md:67`) does NOT resolve from the
  project root and trips L4 stale-anchor warnings. Every `file:line` citation in Testing/Review must
  be a full repo-relative path.
- **Precheck's dirty-tree warning excludes `docs/tasks*`** (the pipeline writes the corpus itself),
  so pre-existing uncommitted corpus changes from another batch are invisible at precheck. They stay
  out of the task's commit — stage only the task's own files.
- **GH Actions run lookup needs eventual-consistency headroom**: a just-dispatched
  `workflow_dispatch` run may not appear in `gh run list` immediately; the fail-loud path (throw,
  no tag mutation) is the safe recovery for the release script.

## 2026-08-13 — 0530

- **Convention:** `every-export-has-tsdoc` fires on exported classes even when the sibling `type` has a doc comment. `WaitError` shipped in f9af0dc5 without one and failed `spur-check` only at `test-post-check`.
- **Gotcha:** Design satellite **Status** can say "landed" while the intro paragraph still says "do not invoke" — grep both, not just the status line.
- **Pattern:** Re-running `/sp:dev-run` on a `done` task must not `task update wip` / `record --transition testing`. Leftover fixes stay in the working tree; status stays `done`.

## 2026-08-13 — 0533

- **Gotcha:** Plan step 1 (catalog bump to `@gobing-ai/ts-dual-workflow-engine` 0.4.31) was excluded from commit `2bf0fdb5` as "concurrent dirt" while D4 notes claimed it shipped. HEAD `bun.lock` still pins 0.4.30. C1 APIs (`collectWorkflowExtensions`) need the bump in the same leftover commit as the consumer.
- **Pattern:** A done-task re-run must not reopen status; leftover catalog + T4/T3 docs are the wrap-up, not a new implement.
Captured to `.spur/run/wrapup-learnings.md` (appended under existing 0510 entry).

## 2026-08-13 — task 0532

- **Historical `<wbs>-verdict.json` artifacts unblock `verifying→done` on archive tasks.** Tasks that
  predate the verdict-artifact feature carry no `.spur/run/<wbs>-verdict.json`, so
  `feature check --strict --as done` fails L4 (`readVerdictArtifact`,
  `packages/app/src/services/feature-check.ts:699`) and `feature sync` stalls at
  `verifying→done`. The fix is artifacts only: write PASS verdicts from existing test/code evidence
  — no new CLI verb, no `team attach`, no `--force` done, no edits to `docs/tasks2/` bodies.
- **L4 reads verdict artifacts only for *done* covering tasks** (`feature-check.ts:615`), so a
  wrap-up task's own scenario stays `L4.scenario-unverified` while the task is `wip`. The final
  scenario of a verdict-artifact task cannot go green until the pipeline's verify→record→done
  certifies the wrapping task itself — expected, not a defect; do not force it.
- **AC `id` must match the feature scenario title exactly** (R-prefix stripped) — matched by
  `rowMatchesScenario` (`feature-check.ts:923`). The verify step's answer-file AC row id must equal
  the scenario title verbatim or the gate re-opens after the task is done.
- **L4 is OR across covering tasks**: a parent task (0195) may carry all 7 G2 scenario rows while
  children 0207–0210 carry subsets. Redundant but correct — no need to split coverage.
- **Frozen `VerifyVerdict` shape** (`packages/app/src/services/task-record.ts`):
  `{wbs, verdict, requirements[], acceptanceCriteria[], checks[], source}`; runDir is repo
  `.spur/run` (`defaultVerdictRunDir`). `checks[]` rows like `{name: targeted-test, status: pass,
  evidence: "exit 0"}` satisfy the record gate.
- **Verdict evidence = freshly-run targeted tests with pass counts, not full-suite runs.** Each AC
  row cites `bun test <file> --test-name-pattern "<pat>"` actually executed this session with
  counts (`startAutostart` 2 pass, `GET /api/team/processes` 11, `stream` 12, `stdin` 4, `list` 2,
  `start/stop` 12). No fabricated PASS: every row maps to a green run; missing web UI test → cite
  component paths as evidence, don't invent coverage.
- **Wrapup-pipeline `agent.run` steps default to `agent.default`, which is not a registered
  executor.** First wrapup run failed in 0s: `Unknown agent: 'agent.default'` (available: minimax,
  omp, omp-deepseek, codex-*, agy-*…). Re-dispatch must name an explicit executor (e.g. `omp`).
- **Even an artifact-only task trips doc-sync T3 and surfaces pre-existing drift.** 04_DESIGN (the
  surface SSOT) was missing six verbs that exist in code — `task deps` (`task.ts:491`), `task
  sections` (`:538`), `task path` (`:1121`), `task verifyall-aggregate` (`:853`), `task run-link`
  (`:1147`), `workflow cancel` (`workflow.ts:616`). Repaired with signatures + exit codes, version
  1.27.0 → 1.28.0.
- **`docs/features/INDEX.md` lags the synced satellite** (G2 still `[active]`): `spur feature
  refresh` owns that at the G2→done transition — flagged, not hand-repaired, per tool ownership.
Captured to `.spur/run/wrapup-learnings.md` (appended after the existing 0532 entry).

## 2026-08-13 — task 0534

- **Verify every premise against the live tree before implementing — two of four forensic findings were wrong on first analysis.** R1 originally said "enable `showSuggestionAfterError`" — it is already on and working (`spur task shwo 0119` → `(Did you mean show?)`); implementing the original wording would have been a no-op and the ticket would close with the bug intact. R2 originally said "hoist the section list into help" — `spur task sections <wbs> list` already computes it. Corrected premises are recorded in the task Notes; do not re-derive them.
- **Commander's `showSuggestionAfterError` is lexical (edit distance) — it catches `shwo`→`show` but cannot bridge semantically-near, lexically-distant guesses like `get`→`show`.** The only close for an observed wrong verb is an explicit alias, not a config flag.
- **Alias over second command:** `.alias('get')` on `task.command('show')` (`apps/cli/src/commands/task.ts:239`) and on `feature show` (`feature.ts:47`) — one help entry, one code path. Never register a second top-level command for a synonym.
- **Alias set is evidence-driven:** `get` was added because 6 independent invocations reached for it; nothing beyond that. Add the next alias when a log shows it — this is what keeps `--help` honest.
- **Point at the command that computes the answer instead of hoisting the answer into prose.** R2's fix appends `Valid section names (no failed write): \`spur task sections <wbs> list\`` to `task update`/`feature update --help` and to the `feature-service.ts:233` rejection. The `task sections` command already interpolates `UNIVERSAL_SECTIONS` from the domain constant (comment at `task.ts:550-551` exists so prose cannot drift); a literal list in help would reintroduce exactly that drift.
- **A forensic analyzer that fails open is worse than one that errors.** R3: the OMP field map documented `input.command`; the live toolCall shape is `arguments.command` (keys `['arguments','id','intent','name','partialArgs','streamIndex','type']`), so the analyzer produced a silent "no test-loop waste" verdict for sessions that ran 40 tests and 147 spur calls — indistinguishable from a clean run. The fail-loud note (zero tool-command count across a non-empty set = broken field map, never idle sessions) is the load-bearing half; the map fix alone leaves the next format change silently wrong again.
- **Fix the analyzer first so before/after measurements are trustworthy** (R3 landed before R1/R2's re-measure).
- **Heuristic thresholds must derive from the domain shape, not task count.** The section-write bottleneck (`> 2× task count`, SKILL.md:205) falsely flagged a healthy 7.6-writes/task feature-impl batch — one write per canonical section is correct behavior for ~9-section tasks. New formula: flag when writes exceed `> 1.5× the canonical section count for the task's variant/status matrix entry` (≈ 13.5 for feature-impl); never hardcode "9".
- **Cross-session findings are agent-independent, not one model's habit** — the same `task get`/`--help` patterns recurred in a parallel Claude Code session. Findings recurring across ≥2 independent sessions are `/sp:rule-scan` codification candidates; the skill forbids inventing rules inside itself, so that is a follow-on.
- **Test-suite constraint:** `apps/cli/tests/commands/feature.test.ts` runs at the A–Z top-level letter ceiling — its alias test deliberately asserts the error contract with no `create`, because one extra feature would exhaust allocation.
- **Alias normalization `split('|')[0]` is safe** (`plugins/sp/tests/helpers/cli-surface.ts`) — Commander alias tokens never contain pipes.
- **Skill-doc changes need no unit test but must not break `spur-cli-parity.test.ts`** — it extracts `TASK_CANONICAL_SECTIONS` (`apps/cli/tests/spur-cli-parity.test.ts:182`).
- **The 4 observed section-name failures were on the feature path, not task** (`packages/app/src/services/feature-service.ts:233`) — when fixing discoverability, check where agents actually stand, not where the command is defined.
- **Preserved from the analyzed run:** zero compactions across 21 sessions, one loop candidate in 876 tool calls, batch-write-then-single-check protocol held (2.6 `task check`/task, under the 3-per-task guard). Counts exact; per-incident waste multipliers are estimates — treat "~20–25 min" as order-of-magnitude, not measurement.
Appended to `.spur/run/wrapup-learnings.md` after the 0534 entry. Verified in file.

## 2026-08-13 — task 0541

- **A two-sided gate is the anti-rotting pattern for compatibility shims.** Modeled on `config/corpus-baseline.json` / `corpus-check.ts`: an unregistered marker fails **and** a manifest entry whose marker disappeared fails — the second half is what stops a suppression list decaying into permanence. Reuse the same "observed vs baselined vs new vs stale" reporting vocabulary so an operator reads either gate the same shape.
- **Build the gate before the shims it governs.** 0541 shipped the tripwire first so 0536/0537/0538 have somewhere to register; a shim task that forgets to register fails its own quality gate with a named violation — the two-sided gate *is* the tripwire. The gate being trivially green until then is by design, not a gap.
- **Seed the manifest empty; registration belongs to the task that creates the shim.** The mechanism ships with no entries; each shim-carrying task records its own `id` (lowercase kebab), `wbs`, `file`, `keepsWorking`, `removalCondition` — all required fields, enforced by the gate.
- **Removal conditions must be objectively checkable, or the shim is permanent.** "Remove when the binary-name form is unused" is unfalsifiable and rejected; "remove when `docs/` and `config/workflows/` contain no bare-binary `--agent` value" is checkable. `docs/04_DESIGN.md` §2.5 defines emptying `config/transition-shims.json` as the definition of transition complete.
- **Marker in a comment, never in code.** `@transition-shim(<id>)` must not change runtime behavior — it is a grep target and review signal; a comment keeps it free of imports or helpers.
- **A standing gate must be cheap and dependency-free.** Full tree walk over 6 source roots ≈ 0.5 s per `spur-check` run, node-builtins only for plugin portability — acceptable standing cost (P3 finding, no action).
- **Exclude build output, `docs/`, and `tests/` from the marker scan.** Prose examples and gate-fixture marker text are not shims; scanning them would false-fail every gate run.
- **Report the two violation directions distinctly, and assert the distinction.** A stale entry fails as "stale manifest entry gone", never "unregistered" — the tests assert the absent word so the directions can't be conflated. Duplicate marker ids in two files are reported once, naming both.
- **Accepted noise, by design:** an invalid entry (missing field) whose marker still exists in source also reports as unregistered (P4 double-report — the actionable message is the incomplete-field one); the manifest `file` field is recorded info, not validated against the scan — the two-sided marker scan is the enforcement, the field is worklist findability (P4).
- **Gates wire into the existing quality chain, not a new opt-in step.** `transition-shim-check` appended to `spur-check`, `spur-check-new`, and both `:full` mirrors (`package.json:78-88`); no new CLI noun/verb (ADR-051) — a check script, not a `spur` surface.
Captured to `.spur/run/wrapup-learnings.md` (appended after 0541 entry; verified in file). Extracted from task files 0535/0536/0537/0538/0542 — all done 2026-08-14, feature B2 role-routing batch.

## 2026-08-14 — task 0535 (Layer-1 role-to-tier table)

- **Right-size the vocabulary by selection consequence, not by name count.** 0344 proposed eight intentions; checked against the stage registry they carried only four distinct tier floors — four names had zero routing difference. Collapsed to four roles, one per tier. The role→tier one-to-one property is self-checking: a proposed fifth role must bring a fifth tier, otherwise it is a synonym.
- **Fold when tiers agree, keep when they differ.** `tester` folded into `coder` because `test` and `implement` share `min_tier: standard` — same eligible executor set; test-writer-vs-implementer is a *prompting* difference the skill carries, not a selection difference. Reopen only with a concrete model strong at one and weak at the other.
- **Naming is a decision, record it.** `utility` → `scribe` (other roles name people; work is mostly derived text). `rule-scan` under `reviewer`, not `scribe`: analysis, not transcription.
- **Supersede, do not rewrite (corpus discipline).** Task 0344 kept its recorded D1–D8; an appended superseding note points at this task. The record of what was decided when is the corpus's value.
- **Consistency is a test, not a convention.** `roles.test.ts` parses the YAML and asserts every invariant against the live command directory and the real registry — without it the file becomes the seventh place tier facts drift.
- **The live directory is the authority, not the decided table.** The decided 31-command list was wrong: the directory held 37. Placed the six extras by the same stage logic and documented the placement; the design itself declared the directory authoritative.
- **The plugin cannot import `@gobing-ai/spur-domain`** — read the registry as text (regex over `schema.ts`), the same discipline as `stage-registry-parity.test.ts`.
- **Word-boundary match vendor strings** so `resolve` ≠ vendor `sol`; take the first yaml fence — safe while the file carries exactly one.

## 2026-08-14 — task 0536 (--agent takes a role; extractPhase retired)

- **Extend the resolution funnel, never fork it.** `resolveExecutorSelector` gained a `'role'` branch; a parallel selector path is the defect class feature B2 exists to close — two selectors that can disagree.
- **Never hardcode the role ids in TypeScript.** Parse them from `roles.md`; a second copy of the list is exactly how the tier prose drifted originally. (Exception that stayed: `AGENT_ROLE_NAMES` in config — test-guarded by a parity test, so it cannot drift; documented as acceptable.)
- **Roles and executor names coexist in one flag only because the collision guard proves the namespaces disjoint.** Match role-first — a closed four-value vocabulary makes a hit unambiguous.
- **A pin is permanent, a shim is transitional.** Explicit executor name = permanent escape hatch, no deprecation warning, load-bearing for workflow pins. Bare coding-agent binary name = registered transition shim with an objectively checkable removal condition; the two-sided shim gate tracks its removal. Warn once (`warnDeprecationOnce` pattern) so a retry loop cannot spam.
- **Reject at the flag boundary before any spawn**, naming both accepted sets; unknown value exits non-zero and spawns nothing.
- **Delete, don't degrade.** `extractPhase` was removed outright — no regex fallback survives; a caller declaring nothing lands on the default role *visibly*, and the stage door is the explicit `--stage` flag.
- **Deletion leaves residue — prune on the next touch.** P3 finding: dead `'phase'` union member and `phase?` param after R4 (no call site passes one). No behavior impact; queued for 0542's edit of the same files.
- **Public CLI surface change needs ADR-051 operator consent recorded** — ADR-033 amended in the same commit (T3) as the surface docs.

## 2026-08-14 — task 0537 (executor binding through spec materialization and drain)

- **Root cause was one dropped field, not a redesign.** The executor name was already correct in config; both hops discarded it. Carry it instead of re-architecting.
- **Silent downgrades are the bug class to hunt.** On-disk proof: config declares `codex-sol` (capable-3, gpt-5.6-sol), spec stores only `type: codex`, so the run was bare `codex` at the undeclared standard tier — no error, no warning. The regression test asserts a spec materialized from `executor: codex-sol` never runs bare `codex`.
- **Additive fields over replacements.** `executor` sits *beside* `type` — AiRunner resolves the runner from `type`, and existing on-disk specs carry only it. Pre-existing specs without the field fall back to `type` under a registered shim.
- **Extend the existing `superRefine`, don't add a second validation pass.** The collision guard grew in the schema's existing member-id-uniqueness check.
- **The namespace guard is three-way** (role × executor × spec id) — roles arrived with 0535, making the original two-way framing incomplete. Each failure message names both colliding names.
- **Ordering inside a rewrite is a contract.** `spec-id` is set *before* the drain selector rewrite because the flag must survive an empty inbox — `runAgentLoop` depends on it. Never move it.
- **Fail loud on a dangling reference.** Inject `isCanonicalAgent` so `resolveExecutor` throws on an executor absent from config rather than silently returning a bare binary — the exact downgrade the task removes.
- **Keep the bare-string member shorthand** (`- claude` → `{executor}`); `normalizeMember` is its contract.
- **A lockstep ts-libs bump rides outside the task's backticked allowlist** — the pipeline `requireDiff` scope guard needs `implementScopeGuard: off`, or the bump ships as its own chore commit first.
- **Unreachable guard code and overstated counts get flagged.** P4: composed-id↔role check can never fire (composed ids always carry a `teamId-` prefix); the Solution said "5 collision cases" but the test implements 4.

## 2026-08-14 — task 0538 (declare role across commands, workflows, team members)

- **Deletion is the deliverable, not a tidy-up.** The hand-restated tier prose existed only because Layer 1 had no file; once it does, it is a duplicate source that can drift. Removing it is the point — and it is how you verify the declaration half was total: a grep for tier literals returning only `roles.md` pointers is the completeness proof.
- **Migration-scoped by ruling.** Touch what the intention layer forces and nothing else; the broad `plugins/sp` defect audit is a sibling feature sequenced *after* so it inventories the post-migration tree.
- **Never invent the mapping.** A command's role is read from its `roles.md` row; a command missing from the table is a 0535 defect to route back, not a judgment call. Command count is 37, not the charting-era 31.
- **Pins beat role routing permanently — `role:` declares the reason, not the executor.** Workflow steps keep their `agent:` pin (a misconfigured box must not capture the run); removing a pin later routes correctly instead of falling to the default role.
- **Preserve real behaviour when re-expressing.** The size→tier rule encodes something real (a large task on a sub-`capable-1` executor burns budget without failing fast) — it must survive as a rule that *reads its floor from Layer 1*, not restate `capable-1` inline.
- **Enforce, don't convene.** Extend the existing `roles.test.ts` rather than creating a new test file; a command added without `role:` fails the suite naming the file.
- **Don't split a self-verifying task.** The deletion half verifies the declaration half, so splitting would leave the delete side unable to tell whether coverage was total — run it on a capable-1+ executor instead of slicing.
- **30-min subprocess timeout hit again** (omp-deepseek on a multi-surface task): implement completed inline per the timed-out-implement runbook; full gate still PASS (5042 tests).
- **The tier-literal scan excludes the test file itself by design** — that carve-out must stay explicit or a future inline literal silently passes.

## 2026-08-14 — task 0542 (--spec flag; agent.default redefined as a role)

- **One flag per concept — and the split is cheapest inside an existing migration.** `--spec` was deferred twice when `--agent` wasn't otherwise changing; redefining `--agent` anyway made the split cost one deprecation window instead of two.
- **`agent.default` migration is a three-way branch, not a fallback chain.** Known role → new semantics; known executor name → warn once + legacy fallthrough under a registered shim; neither → fail naming both accepted sets. The middle row is the load-bearing one: silently treating a stale executor name as an unknown role routes every undeclared dispatch to the wrong tier with no signal.
- **A role is not a unique address.** Two members can share a role — the identical multiplicity argument G4 applied to coding-agent kind — so `--spec` takes ids only.
- **Don't re-flatten what 0537 fixed.** The spec→executor binding must survive the flag move; the occupant record must stay byte-identical. `spec-id` set before any selector rewrite, unchanged.
- **Process-global warn-once sets are unobservable in a shared test process** — earlier tests pre-warm the once-set, so first-warning assertions need a fresh-process test file (`agent-spec-flag.test.ts`).
- **Path-literal markers trip the `sp-runtime-path` rule.** The partial implement wrote `config/workflows/` in the shim marker; the convention is the `.spur/workflows/` symlink path. Matches the 0536 marker convention.
- **Timed-out implement leaves a non-compiling tree — the runbook is: define the missing symbol, fix failure swallowing, then re-run the full gate.** `resolveAgentAuto` was swallowing the R2 exit-2; the inline completion fixed it.
- **Config migration must be loud, never silent reinterpretation** — every existing config's `agent.default` value changed domain; the warn-and-legacy branch kept this repo's own `omp-dsv4-flash-opencode` working under a shim.

## 2026-08-14 — dev-runall feature:E6 (tasks 0557/0558/0559)

- 0557: run-to-session mapping — new `history_run_session` table with `exactness` (exact/unresolved) + `mechanism` (observed/supplied); run path never writes imported-history tables. Watermark at invoke start = timestamp capture only (never a directory walk); resolve after exit; any failure records `unresolved`, never fails the run.
- 0557: the minted `runId` was never threaded into `agent.invoke.*` payloads (system_events.run_id NULL for all 202 events). Fix: pass `correlation: { runId, executionId }`; the tap's existing `nested.runId` lookup does the rest — no second correlation channel.
- 0558: retro-correlation by bounded time window; estimated/inferred rows never overwrite exact ones (EXISTS guard in DAO write path, not convention).
- 0559: cost attribution repointed at history_message typed token columns via attributeActionCost; dead ETL path (queryEtlRecords/SOURCE_TABLES) deleted; exact/estimated folded apart, never summed.
- 0559: ts-libs fix delivery — detectProvenance removal requires a lockstep ts-libs release (bun run bump-ver <ver> --push, OIDC CI publish) THEN bun update in the monorepo. The tag trigger didn't fire on push; workflow_dispatch on main published the same version (workflow reads package.json versions). Pre-push lefthook blocks on pre-existing lint warnings — fix the warning (rename to_col), never --no-verify.
- Batch ops gotchas: inline implement can exhaust implementTimeoutMs (30 min) on large tasks mid-work — raise the budget for resume (partial state carries). A hung review subagent (zero tool calls >5 min) should be stopped and re-dispatched fresh — no partial mutations to protect when nothing was called.
- Verdict answer files: stray review-table rows leak into the AC table and trip ac-row-dropped warnings — cosmetic, verdict stays authoritative.

# Wrap-up LEARNING-CAPTURE — Feature E3 (tasks 0548, 0549, 0550)

Raw markdown grouped by date + task WBS. Captured from verdicts, verify answers, test-gate logs, and
commits. Date is the task's done date (UTC).

## 2026-08-14 — 0548 (measure incremental import + analyze cost on real data)

### Conventions

- Real-data history validation must use a source-local binary (`bun run apps/cli/src/index.ts …` or
  built `apps/cli/spur.js`), never a bare global `spur` — mandated after the 2026-08-10 backfill ran
  old code ~83 s. Every `spur history import` prints a provenance header (`binary:` + resolved
  `@gobing-ai/ts-llm-jsonl-importer@<version>`); `--json` embeds the same `provenance` field.
- A measurement task produces a citeable artifact (precedent `docs/tasks2/0347-inventory.md`) and
  leaves the full `spur-check` gate to the pipeline's test hop (implement-scope rule: the full gate is
  never run from inside implement).
- Measure the condition the trigger will actually run in (steady state), then the backlogged case as
  an upper bound — a cold full import is the wrong number.

### Patterns

- Import and analyze measured in **separate** processes so they can be triggered at different
  cadences; a single combined number hides the order-of-magnitude split (import ≈ 20.6 s all-fanout,
  analyze ≈ 9 s over 1.5 M records).
- Ledger dedup (`record_hash TEXT PRIMARY KEY` on `history_import_ledger`) makes idle-period backlogs
  near-free: 248k re-parsed lines → 34 net inserts.

### Gotchas

- `--source all` also imports gemini (3,083 records) and opencode (28,149 records) on this machine,
  contradicting the "unsupported sources import nothing" assumption of the 2026-08-06 ruling. Scope
  decision (six full-fidelity vs all) must be explicit before quoting window arithmetic (13.9 s vs
  20.6 s).
- n=1 measurements: each import condition measured once; conclusions carry ≥10× margins so the R5
  recommendation holds, but downstream tasks must not quote per-source figures as more precise than
  run-to-run variance.
- Raw run JSON/time files under /tmp/0548/ were deleted after transcription — figures are auditable
  through the artifact, not raw payloads.

## 2026-08-14 — 0549 (enqueue coalesced history refresh on work completion)

### Conventions

- Off the hot path is a project principle (deterministic over hidden automation): the trigger enqueues
  and returns; the refresh never runs inline on the firing operation.
- The trigger is explicit + opt-in config (`history.refresh.on_completion`, default off), observable,
  and disable-able without code edits — hidden automation is ruled out by the constitution.
- Trigger points are exhaustive and terminal: task-done + pipeline-run completion; never "every CLI
  invocation".

### Errors fixed

- **P2 correctness/concurrency:** coalescing made atomic via `INSERT … ON CONFLICT DO NOTHING` + a
  **scoped partial unique index** `queue_jobs_history_refresh_pending_unique`
  (`queue_jobs(type) WHERE type='history.refresh' AND status='pending'`). Index scoped to ONE type on
  purpose: `task-action`/`feature-action` legitimately hold multiple pending rows. Cross-process
  concurrency test added (`packages/domain/tests/db.test.ts:201-244`).
- **P3 observability:** `enqueueHistoryRefresh` returns the POST-merge payload (merged burst window),
  asserted in tests.

### Patterns

- Coalescing join: merged payload keeps earliest `windowStart`, extends `windowEnd` to latest
  completion, `nextRetryAt` slides to `now + debounce_ms`; once claimed (`processing`), next
  completion starts a fresh job — an in-flight refresh is never starved.
- Debounce default (600 000 ms) follows 0548's measured figures: window must dwarf the import cost
  (~20.6 s) so a burst pays one import.

### Gotchas

- **Server-only consumption (P2, documented not fixed):** `history.refresh` jobs are consumed ONLY by
  `spur serve`'s `JobWorkerService`; the CLI has no worker/scheduler. A CLI-only operator (common:
  `spur task done` / `spur workflow run`, incl. runall parallel agents) enqueues a pending job that
  never runs without the server. Operator-confirmed intended (2026-08-14); documented as a
  precondition in `docs/04_DESIGN.md` + task `### Notes`.
- **Coalescing migration residual:** `CREATE UNIQUE INDEX IF NOT EXISTS` fails on an existing DB that
  already holds duplicate pending rows of that type (only possible via the pre-fix race); none
  expected since the trigger is opt-in and default-off.
- 0548's single-flight guard + stricter cadence recommendations were NOT implemented here — recorded
  as residual, not silently dropped.

## 2026-08-14/15 — 0550 (watermark live sessions + report refresh coverage honestly)

### Conventions

- Honesty about coverage is a hard requirement: a refresh must report `{ refreshed, skipped, window }`
  rather than bare success, so the reader can tell current data from stale.
- Additive output: `sessionState` is output on the artifact, never a new DB column — pre-0550
  artifacts are unaffected (absent ⇒ unknown).

### Errors fixed

- **Watermark role-unknown regression (P2, review-fix):** the original watermark predicate treated a
  final `role='unknown'` / role-less message as *not assistant-like*, so the session was marked
  in-progress and its data **zeroed** — but the claude mapper writes `'unknown'` for role-less
  messages and imported rows commonly lack a role. Fix: role-less / `'unknown'`-role imported messages
  **degrade to complete** — analyzed, not zeroed. New regression test
  `packages/domain/tests/analytics/watermark.test.ts:181-202` (final `role='unknown'` no tool call ⇒
  state complete, watermarkSeq = maxSeq, rollup counts 3 messages / 42 input tokens).

### Patterns

- Watermark policy: analyze bound to the last **complete turn** (assistant-like, non-meta message with
  no open tool call); everything after is a possibly-incomplete trailing turn excluded from derived
  values. Where "complete" is ambiguous (no tool-call rows), degrade to "last message is assistant-like".
- Growing in-progress session contributes only the completed portion to totals (30 tokens not 80) —
  verified by test.

### Gotchas

- Pre-0550 behavior for complete sessions is unchanged — no data is excluded; the policy only affects
  sessions still being written.

## Cross-task — bun 1.3.14 coverage-exit-1 bug (all three tasks)

- **Symptom:** `bun test` prints "0 fail" then `error: script "test" exited with code 1`; the
  project coverage gate (bunfig `coverageThreshold` lines 0.9 / functions 0.8, plus the
  `.coverage/lcov.info` post-check) exits nonzero spuriously.
- **Root cause:** Bun 1.3.14 coverage instrumentation is unreliable from monorepo root with
  `--coverage`; lcov is sometimes written to a workspace-relative dir, sometimes not at all, and the
  gate fails closed. Focused runs apply the repo threshold to every loaded dependency pulled through
  package barrels, so a single-file target at 100% can still exit 1.
- **Workaround (this batch):** judge test success by "0 fail", not exit code; use the per-file
  coverage row as focused evidence; verify the real gate with `bun run test`. 0549's test-gate.status
  shows FAIL purely from this spurious exit while the actual suite was 51 pass / 0 fail.
- **Where recorded:** `.spur/context/buglog.md` (bugs 146/148/762 + root-coverage instrumentation),
  `.spur/context/learnings.md`.

## I3 batch learnings (0539, 0540) — 2026-08-15

- `spur task verdict --from-answer` requires a `| Req | Status | Evidence |` markdown table (header located by column name); free-form PASS prose parses to UNKNOWN. (0539)
- Reviewer/implementer subagents reliably trip on `intercom` AFTER delivering complete reports — treat that error class as benign; validate the artifact, not the exit status. (0539, 0540)
- Inline YAML action execution: yq `-o=json` with brackets + jq `===CMD===` delimiters + awk split; each action = own bash process with env exported. (0539)
- `task update <wbs> <status>` is positional; `--status` is unknown. Status hops todo→wip→testing are host-driven when subagents implement. (0539)
- Reviewer minor diagnostics that are polish, not defects, go to wrap notes — no fix cycle. (0540)

## 2026-08-15 — M5 batch 1 (0543, 0544)

- **Extend the union, do not fork it.** Role became the primary axis by relaxing `executor` to optional on the EXISTING member schema + one superRefine (R4), not by adding a parallel member type. A second member shape is how the tier prose drifted before.
- **One selector, never two (0543 R1).** The role → tier → cheapest-eligible funnel was extracted from `AgentService.resolveRole` into a shared `cheapestEligibleExecutors` — `--agent <role>` and team materialization now route through the same code. The task's own design demanded this; duplicating the sort in team-service would have created exactly the disagreeing-selector defect feature B2 exists to remove.
- **Derive local ids in ONE shared function.** `memberLocalId` (config core) is called by config-load validation AND materialization AND autostart derivation — config-load ids and materialized spec ids can never disagree. Indexed `<role>-<n>` by declaration order, frozen.
- **Unset is a value (0544 R4).** Undeclared role renders literal `unset` in human output and the Board badge, and is field-absent (undefined) in `--json` — never blank, never back-derived from the executor's tier. Tier inference over executor names is the exact failure feature B2's terrain notes record.
- **Zod 4.4.3 enum errors are terse.** Default enum error ("Invalid option: expected one of …") omits the received value; `z.enum(vals, { error: (issue) => new Error(...) })` gives a dynamic message naming value + accepted set while preserving the union type. Union parses nest variant errors in `error.message`, not top-level `issues` — assert on `error.message` in tests.
- **Inline-driver + worktree pitfall: agent.run stages must NOT dispatch native subagents when the batch runs in a worktree.** A native subagent shares the HOST tree, not the worktree — it would implement in the wrong checkout. The inline driver contract's eligibility condition 4 (subagent shares the working tree) fails; execute the stage in the host with every command pinned to the worktree cwd.
- **Biome forbids `!` (noNonNullAssertion).** Replace with an explicit undefined check (cheapest-eligible winner) or a cast in tests — never `biome-ignore` to force green.
- **Edit-tool hazard with structural-summary reads.** A ranged read can render elided bodies as `{ … }`; using that rendered text as an edit old_string corrupts the target block (mangled a describe header mid-task). Always verify edits that matched suspiciously against `git diff`/raw read before proceeding.

Captured to `.spur/run/wrapup-learnings.md` from task 0547 (run `dev-run-0547-3751c`; task list arrived empty, resolved to the run's task).

# Working learnings

## 2026-08-15 — 0547. Attribute token totals to roles by joining run attribution to the history plane

Verdict: PASS (R1–R5 MET, AC R7/R8 MET). 11 tests, 0 fail; `role-tokens.ts` 100% function / 93.83% line coverage.

### Conventions

- **Tokens, never prices** (operator ruling 2026-08-13). Per-model pricing changes faster than any table can track, so a stored price is a stored error. `costUsd` on `CostRecord`/`TokenTotals` is left untouched — neither extended, populated, nor read. New surface carries no currency field; a test asserts it by regex on serialized output (`/costUsd|cost_usd|price|\$|usd/i`) plus a key check.
- **Never-fabricate invariant.** Absent usage → `unmeasured: true` with the matched-run count, never zero tokens presented as observed fact. `recordsWithUsage > 0` gates bucket population. A role with no matched rows or no usage reads unmeasured; observed-zero (measured 0 tokens) is a distinct, separately-tested state.
- **Exact vs estimated never summed.** `exact` and `estimated` are separate buckets per role (R4); summing them discards the only trust signal the operator has. Mirrors `attributeActionCost`'s split.
- **Coverage is part of the answer.** Report `matchedRuns`/`totalRuns` per role; partial coverage is the expected condition (feature E1: `history_etl_*` dead for six sources), never silently compensated.
- **One extractor, one fold.** Reuse `extractClaudeTokens` / `foldTotals` semantics; a second implementation is how the two drift. Typed columns summed in SQL (`inputTokens` = fresh + cache-read + cache-write — never subtract cache).
- **Frozen-names table verified against the live tree before implementing.** Pinning `file:line` + semantics + "never call" list upfront is what made the premise correction possible.
- **T3 same-commit surface docs.** `docs/04_DESIGN.md` updated in the same commit.
- **Accepted ceilings are documented, not hidden.** Time-window narrowing absent and per-message attribution inside shared sessions are recorded in a `ponytail:` comment naming the upgrade path (per-message run stamps), matching the existing `attributeActionCost` ceiling.
- **Missing tables read as empty, never throw** — unmigrated DB and dead history plane are tested.
- **Null-role group included** (pure pins), mirroring 0546 parity; 0552 must render it distinctly.

### Errors fixed

- **Premise correction (blocked the task as specified):** the "reuse the `run-cost.ts` join" instruction was written from code shape, not from data. Measured against the live `.spur/spur.db`: all 10 `history_etl_*` tables hold 0 rows; `history_message.run_id` is NULL for all 1,296,633 rows (column and index exist, nothing populates them); real tokens live in typed columns on `history_message` (166,162 rows carry them). Resolution: 0557/0558 built the `history_run_session` run→session mapping; 0547 joins routing rows → mapping by indexed `run_id` → `history_message`.
- **P3 review fix — `matchedRuns` double-count (R5).** First fold summed per-exactness `matchedRuns`, so a run with mappings in both exactness classes counted twice in coverage. Fixed with a `matched_runs` CTE counting `DISTINCT run_id` per role across both classes; assignment, not accumulation, in the assembly loop. Regression test: "a run mapped in both exactness classes counts once in coverage".

### Patterns

- **Measure data before trusting code shape.** The premise-correction table (live row counts + consequence per premise) is the template for "is this join actually reusable?" — check data existence, not just API shape.
- **Two indexed SQL passes:** attributed runs (window-bounded routing rows), then folds grouped by `(role, exactness)` — avoids one wide join.
- **Deterministic output:** roles ordered `role ASC, nulls as ''`; window reported in the result rather than implied.
- **Executable evidence per AC row** — every behavior-bearing AC carries a named test; verify asserts "no currency field" via serialization regex + key check, not just type inspection.

### Gotchas

- Reusing code by shape ≠ reusing it by data path: `extractClaudeTokens` is the dead ETL-payload path, not the live typed-column path — know which one actually reads rows.
- `claude` and `codex` contribute 0 token rows despite being full-fidelity sources — bounds how much of the roster this feature can ever measure (E1 scope).
- Never reintroduce length-based token estimates (task 0474 R7 removed the 4-chars-per-token heuristic) — an estimate entering a total is the fabrication the forensic contract exists to end.
- Distinct-run counting in coverage: accumulate per-class then sum, and a run straddling exactness classes inflates the numerator — use `DISTINCT run_id`.
Appended to `.spur/run/wrapup-learnings.md` — `## 2026-08-15 — task 0552` entry after the 0542 block.

Source: task file `docs/tasks4/0552_render-role-routing-and-token-consumption-on-the-board.md` (done 2026-08-15). Nine learnings:

- **Conventions** — render-don't-re-derive (consume 0546/0547 as-is, route holds no query/window logic); extend-via-tab-registry not a peer module; permanent exclusions asserted by regex both sides, not just documented; T3 docs same commit; ADR-005 §4 type seam over scratch DB.
- **Patterns** — narrow the envelope once at the client boundary; `Promise.all` honest-failure composition matching sibling handlers; single `parseRoutingSummaryResponse`.
- **Errors/gotchas** — flattening unmeasured/estimated/no-data-yet into `0` is the core failure mode; trusting 0547's `unmeasured` boolean requires knowing its invariant (`exact === null && estimated === null` at `role-tokens.ts:166`); `toContain('4')` substring assertions cross-match digits (row-count is the real guard); review scoped to task diff, concurrent 0539/0540 edits excluded.

Format matches prior entries: dated header, title, bolded lesson + rationale, `file:line` evidence.

## 2026-08-15 — task 0561

Source: task file `docs/tasks4/0561_harden-verdict-ac-row-id-matching-so-embedded-gherkin-bodies.md` (done 2026-08-15). Learnings:

- **Conventions** — verdict artifacts are evidence, never rewritten at parse time: `extractAcceptanceCriteria` (`task-verdict.ts:200-207`) takes `cells[0]` verbatim; fix the matcher, not the parser, so every on-disk artifact is repaired without re-derivation. Fix the single choke point every caller routes through (`rowMatchesScenario`, `feature-check.ts:923`) — no new API, no exported symbol, no new file, no shared normalization helper for one call site. Anti-patterns written down in the task ("do not implement" list) and enforced during review.
- **Errors fixed** — verdict id preserved the full Gherkin body (`Scenario: R4 — … (Given … / Then …)`), exact normalized-title matching in the feature scenario gate (`isScenarioVerified`, `feature-check.ts:681-696`) flagged `L4.scenario-unverified` against a PASS/MET verdict, forcing post-hoc answer-file surgery (task 0558, E6 batch). Root cause was the matcher, not the parser: `normalizeTitle` (`packages/domain/src/bdd/coverage.ts:57-65`) absorbs prefix/case/quotes/whitespace but nothing trailing. Fixed additively: `bodyStripped = stripped.replace(/\s*\([\s\S]*\)\s*$/, '').trim()` as a third derived form beside `id`/`stripped` (`feature-check.ts:926-940`).
- **Patterns** — additive matching: four existing comparisons untouched, two added — never replace existing comparisons with the new form, or legitimately parenthesized titles regress (R2). Greedy `[\s\S]*` anchored from first `(` to string-final `)` strips a whole trailing parenthetical incl. nested pairs and line breaks; a conservative `[^(]*` leaves a dangling fragment (Q1 closed greedy). Backstop + guidance split: matcher is the backstop for broken artifacts, the style guide (`ac-style-guide.md` "id is exactly the scenario title") is the prevention half — guidance alone already failed once. Frozen design shape agreed pre-implementation; implementation matched it exactly.
- **Gotchas** — accepted ceiling (Q2): a title legitimately ending in `(...)` *and* carrying an appended body (`handles (a) and (b) cases (Given …)`) strips from the first `(`, no form matches → still unverified, same as before, not a regression. Greedy regex is O(n²)-worst-case on ids without a trailing `)` — negligible for short sentence ids. `feature_id` unset on purpose: E6 is done, linking a backlog issue under it would leave a done feature holding unfinished work. Doc drift: "six new tests" vs 8 added (5 e2e + 3 direct) — fix count on next touch. E6/0558 regression AC verified via verbatim-faithful *reconstructed* fixture (literal `.spur/run/0558-verdict.json` lived in deleted sibling worktree `spur-new-runall-e6-e91f`); byte-for-byte artifact test needs the run dir restored. Unpinned path: `bodyStripped === sc.alias` (e.g. `AC-1 (Given …)`) has no direct test — recommend a one-liner on next touch.

## 2026-08-15 — feature G5 batch (tasks 0565, 0566)

### 0565 — Headless --agent inline special error

- Frozen-message pattern: a stable greppable error text lives as ONE exported const
  (`AGENT_INLINE_HEADLESS_MESSAGE`) co-located with the resolution it guards
  (agent-service.ts), imported by CLI + workflow action. Tests assert the text verbatim,
  not by substring/pattern. This makes the contract greppable and single-sourced.
- Split-by-class error contract: `inline` on headless surfaces = exit 2 special message;
  invalid names keep the existing flag-boundary rejection (`Unknown agent:` naming valid
  values). Do not merge the classes into one error.
- Exit code 2 (usage class) reused for the inline rejection — no dedicated exit code.

### 0566 — Explicit-inline zero-dispatch contract

- The frozen `rg` sweep pattern (`inline.{0,40}(omit|agent\.default)|synonym for omit|exactly .inline`)
  is **pattern-invisible to `default: inline` cells** — 17 command files still defaulted
  `--agent` to `inline` post-sweep. Sweeps over inline≡omit equivalence must also grep
  `default[: ]+inline` (review found it; verify --fix all corrected it).
- Review PARTIAL → verify `--fix all` is the designed fix loop for doc-contract tasks:
  the review surfaces P2/P3 gaps, verify applies the fixes and re-verifies. No ad-hoc
  fix hop needed.
- next-router/SKILL.md documents dispatch routing rules that skill docs elsewhere assume
  inverted — when inverting a routing rule (inline no longer overrideable), grep the
  router docs, not just the command docs.

### Batch-wide

- Strict feature check (feature-derived runall preflight) aborts on
  `L4.uncovered-feature-scenario`: every feature scenario needs a covering task link.
  R5 (edge) was uncovered because its behavior lived inside 0565's scope but was never
  linked — link edge scenarios to the task that owns their regression guard.
- `spur task verdict` warns when REQUIREMENT rows (bare R1 ids) match no feature scenario,
  but the L4 gate credits the ACCEPTANCE rows — key AC rows by FULL scenario title
  (`Scenario: R2 — …`), then the warning is diagnostic-only.
- `project-start.test.ts:181` ("port polling times out") is a timing flake — passes
  standalone; do not attribute to unrelated diffs (0565's gate hit it once).
- Worktree inline runs: `.spur/context/.session.json` is absent in a fresh worktree →
  the driver allocates `host-session-<run-id>` and records the fallback in the run log.
- Recorded `## Testing` evidence anchors from verify answers must be project-root
  resolvable: abbreviating `plugins/sp/commands/dev-runall.md:84` to `dev-runall.md:84`
  produces L4.stale-line-anchor warnings.

## 2026-08-16 — task 0572

Source: task file `docs/tasks4/0572_move-role-tier-ssot-from-roles-md-into-packages-config-code-.md` (done 2026-08-16) + diff of the 16-file change map + ADR-061 (`docs/00_ADR.md:642`). Learnings:

- **Conventions** — SSOT placement follows dependency direction: the role→tier map is a CLI routing contract, so it lives in `packages/config` (`DEFAULT_AGENT_ROLES: ReadonlyMap<AgentRoleName, AgentRoleSpec>`, `index.ts:173`) beside the closed vocabulary `AGENT_ROLE_NAMES` — extend, don't duplicate; keep it a CF-safe literal so the config-load collision guard can prove the vocabulary. Plugin markdown the core regex-parses at runtime is implementation drift, not SSOT. Delete-don't-shim: code defaults were byte-identical to the last parsed values, so the `bundledRolesFile`/regex walk-up was deleted outright and no `@transition-shim` entry added (R4 pins this; a fallback could only reintroduce drift). Execution-order pattern: `options.agentRoles ?? resolveAgentRoles(options.agentConfig)` at the call site (`context.ts:113`) keeps explicit map injection for tests; merge happens at the CLI boundary, `AgentServiceContext.roles` type untouched — resolution never reads the field.
- **Errors fixed** — two inversions: (1) core role dispatch hard-failed with `Unknown declared role` when the plugin tree was missing/stale (resolution could fail silently); (2) the plugin test (`roles.test.ts`) owned the frozen regex shape of the CLI's runtime dependency. Fix: `agentRoles` is now always defined on `CliContext`, and R9 tests the plugin's *own* projection against the code SSOT. Zod 4 trap: `z.record(z.enum(…))` requires ALL enum keys present (exhaustive record semantics) — contradicts the optional-subset override; `z.partialRecord` swallows custom enum errors behind a generic "Invalid key in record". Fix: `z.record(z.string(), …)` + superRefine for closed-vocabulary rejection, message naming the accepted four (0543-R5-shaped). Test fallout enumerated up front in Q&A: `agent.test.ts:861` repointed from `bundledRolesFile`/`parseAgentRoles` to `resolveAgentRoles()`; `team.ts` consumes the map and is untouched.
- **Patterns** — parity gate with teeth: R9 reads the SSOT constant as *text* (regex over the Map literal) because plugin trees install into foreign repos and cannot resolve `@gobing-ai/spur-config` — the Design's "import the constant" citation was factually wrong for that tree, caught and recorded as a deviation (same discipline as the pre-existing `AGENT_ROLE_NAMES` parity test). The gate includes a mutation check (flip `tier: cheap` → `tier: standard` in a mutated copy; must drift or the assertion is vacuous) and a banner assertion (`DEFAULT_AGENT_ROLES`, `packages/config/src/index.ts`, "generated view" present). roles.md keeps an HTML-comment projection banner naming the code SSOT; the commands half stays plugin-owned (command frontmatter is its SSOT). Per-field merge override: `override?.tier ?? spec.tier`, absent role → default wholesale.
- **Gotchas** — parity only fires when `plugins/sp` tests run (they are in the standard suite/CI, so drift is caught, but not locally at config load). The plugin-internal `stage-registry-adapter.ts` stage floors still read roles.md — intentional (plugin owns its projection). The stale gitignored `apps/cli/config/` staging copy's comments now contradict ADR-061 — must be regenerated before publish; a standard build step, but easy to miss since the file is gitignored. R5 (byte-identical resolution) depended on leaving roles.md's fenced block byte-untouched by the diff — the projection's value is only meaningful against the frozen fixture. Implementation was left uncommitted in the working tree at done — 16 modified files, six of them docs (ADR/constitution/architecture/design/example config all named the old SSOT and needed same-commit sync); commit-per-task means the evidence only lands with the commit.

Captured to `.spur/run/wrapup-learnings.md` (appended after the 0561 entry, same format).

## 2026-08-16 — task 0569

Source: task file `docs/tasks4/0569_dev-history-load-degraded-source-tolerance-for-bare-runs-exi.md` (done 2026-08-16) + working-tree diff (4 source/doc files + task file, +169/−32 plus task evidence) + `0569-verdict.json` (PASS).

- **Conventions** — consume domain-owned exit-code semantics instead of re-deriving health: the script reads `computeExitCode`'s contract (`packages/app/src/services/history-service.ts:973` — `0` clean / `1` every source failed / `2` mixed-or-degraded) and splits on it, never on child-process prose; warnings derive from parsed import JSON only. Tolerance is behavior, not a mode: no opt-in flag on a frozen flag surface, and tolerance stayed narrow — only exit 2 is a *defined* degraded signal; exit 1 and any other non-zero keep the abort (analyzing after all-failed yields a confusing empty-window error). Tolerate-and-warn matches the house precedent (`history-refresh-service.ts` daily pipeline: degraded fan-out is non-fatal, reported per source, never an abort). Payload discipline: top-level `warnings: DegradedWarning[]` only when non-empty, so clean-run JSON stays byte-identical for existing consumers; the human warning is gated on `!args.json` to preserve the single-object stdout contract. Feature-scenario amendment lands in the same commit as the code (T3 surface rule analog); feature files have no `--section` verb — edit directly, then `spur feature check I5 --json` (exit 0, `pass: true`).
- **Errors fixed** — test title lied: the new abort test was titled `'exit 2 (all-failed) — analyze is never invoked, exit 1 propagates'` while its fixture ran `importExit: '1'` — assertions correct, title misdirected anyone grepping "exit 2" away from the tolerance describe block; fixed as a one-word edit under `--fix all` from review P3. Lesson: titles must name the actual fixture exit code. Silent-degradation edge (P4, noted not fixed): import exits 2 but emits unparseable stdout ⇒ `degraded = []` ⇒ no warning anywhere and the final fallback payload reports `import.exitCode: 0` while the child really exited 2 — reachable only with a binary that exits 2 without valid coverage JSON (real CLI never does); documented, no action.
- **Patterns** — stub-script test with branch-by-exit-code: the `writeStub` + `SPUR_BIN=/bin/sh` stub now branches import on exit code (1 → single failed entry; 2 → degraded fan-out with `agy` degraded parseErrors=203 + `pi` ok + a `source-degraded` warning; 0 → clean), so one stub serves all three branches. Behavioral assertions beyond exit code: analyze was never invoked is proven via the stub's calls log; JSON-mode stderr must be `''` (pins the single-object contract); clean-run payload asserted to have no `warnings` key. Verify ran a live probe on this machine's real exit-2 fan-out (`agy`, 104 parse errors) → analyze ran, exit 0, `warnings[0]` named agy with counts — real degraded data, not just stubs. One-language rule: the human stderr block reuses the CLI's own renderer wording (`history.ts:324` per-source status + error counts) so both output surfaces agree. `spur task check 0569` PASS carries two advisory DD-09 WARNs (R2/R3 titles don't text-match feature I5 scenario titles) — feature R9 pins the behavior under different wording and R3 is a doc-sync scenario that can't be a product AC; advisory, leave unless the title-match rule tightens.
- **Gotchas** — the whole task exists because re-auditing 0567 (done via `--force`) surfaced that fail-hard permanently blocks bare `--source all` runs on machines hosting a corrupt source — agy here has 203 parse errors in Antigravity's own log chunks, unfixable by this project (upstream corruption is the source's problem, explicitly a non-goal). Sequencing: operator first chose the documented `--source <name>` workaround and kept fail-hard; this task shipped only because that workaround proved noisy — the deferred-alternative pattern: record the decision, keep the task file as the fallback, ship when reality calls for it. Exit-2 handling must not silently warn-and-succeed in JSON mode — the `warnings` array is mandatory on the tolerated path when degradation exists. Field-name parity matters across surfaces: `parseErrors`/`validationErrors` must match `CoverageEntry`'s real emit (`history-service.ts:546`) or the JSON contract drifts; counts default to 0 when absent. Implementation left uncommitted in the working tree at done — 5 modified files (script, tests, command doc, feature file, task file), same wrap-after pattern as 0572.

## 2026-08-16 — task 0575

Source: task file `docs/tasks4/0575_authoring-time-task-size-warning-on-spur-task-create-update-.md` (done 2026-08-16, pipeline run `99A9FB3E` / session `mswlw0hh-2qe6hxc5`) + commit `e4dc09eb` (4 files, +130/−9) + `0575-verdict.json` (PASS, 2 req + 6 AC MET).

- **Conventions** — ride existing channels, add no surface: the warning folds `report.reasons` into the mutation result's existing `warnings?: string[]` (`task-service.ts:191`), so `apps/cli` needed **zero change** — the CLI already renders warnings to stderr in human mode (`task.ts:315-317`) and inside the payload under `--json` (`:313`). Spread `[...(result.warnings ?? []), ...reasons]` mirrors the `checkAcSubsetWarning` fold (`task-service.ts:1138-1145`) so warning sources compose, never overwrite. Thresholds stay single-owned: call `evaluateTaskSize(content)` with **one argument** (omit `limits` → `DEFAULT_TASK_SIZE_LIMITS`, max 5 R / max 8 Plan; omit `executor` → size-vs-capability tier branch stays dormant), parity pinned by `plugins/sp/tests/task-size-precheck.test.ts:76`. Advisory by construction: the section write lands first, evaluation reads the whole post-write body (a Plan write must still see the file's R-items), exit code unchanged, `ok === true` returns the result untouched (no empty-array churn). Trigger sections only — `Requirements`/`Plan`; Background/Design/Solution/Testing/Review writes stay evaluation-free. ADR-051: an observable output change on an existing verb needs recorded operator consent even when the code diff is confined to `packages/app` — small diff ≠ exemption (task Q13); approval recorded in the task Background before code began.
- **Errors fixed** — no runtime code errors surfaced (implement + review + verify all first-pass clean); the corrections happened *before* implementation, during refine: Q11 dropped `spur task create` as a trigger — the standard template seeds placeholder Requirements, so a fresh create has 0 R-items and the warning can never fire; wiring it is dead code (premise-verification rule at `--depth ready`). Q12 overturned the original "thin wiring in `apps/cli`" design — reading `task-service.ts` showed `warnings[]` already exists and both render modes flow through it, so a CLI stderr write would have forked the channel and silently skipped `--json` consumers. The seed was parent 0568 failing its own size gate (6 R-items vs `maxReqs: 5` at precheck); splitting R1 out cleared 0568 to exactly 5 — the warning exists so oversize surfaces at creation, not after a run + round-trip.
- **Patterns** — unit tests: `sizeWarnings()` filter helper asserts only the size-related subset of `warnings[]`, so tests compose with unrelated warnings instead of asserting the whole array; non-blocking proven at unit level by asserting the write landed on disk (`**R6.**` present) *and* the warning fired; whole-body precedence pinned by writing 6 R-items then a small Plan — asserts the R-item warning fires from the file body and no Plan-item warning for the small Plan. E2E probes against the **rebuilt real CLI** (`./apps/cli/spur.js`) in an isolated `--folder` scratch corpus (`/tmp/0575v`): human mode → stderr carries the reason; `--json` → `jq -e` validates stdout and `warnings[]` holds the identical string; exit 0 in both modes. Suite-triaging: 3 full-suite failures were **stash-verified pre-existing at clean HEAD** (corpus-check git-replay 5s bun timeout — 29/29 green at `--timeout 30000`; rule.test.ts stop-on-first flake passes isolated) before attribution; targeted first (`bun test packages/app/tests/services --test-name-pattern 'size|warning'`), then lint + parity test + `spur task check`.
- **Gotchas** — the entry condition for a parked consent-gated task is the *recorded* decision, not a resume formality: approval came via the consent ask surfaced at the start of `/sp-dev-run 0575 --auto --next`. `spur task check 0575` PASS carries 3 pre-accepted L4 advisories: `missing-feature-id` deferred with owner (matches parent 0568; harness self-improvement has no home feature), `gate-language` accepted — the gate is a **human consent decision**, not an upstream task dependency, and the wording must stay visible (it is the whole reason the task was parked). Emit `report.reasons` verbatim — identical wording at authoring and precheck time is the point; never compose new message text or duplicate `5`/`8`. Cost: one extra file read + pure evaluation per Requirements/Plan write only, mirrors the `checkAcSubsetWarning` precedent. T3 doc row landed at `docs/04_DESIGN.md:1330` in the same commit; doc-evolve follow-up `cf664a30` (ADR-051 amendment + 04 frontmatter bump) came in a separate commit.

Captured to `.spur/run/wrapup-learnings.md` (appended after the 0569 entry, same format).

## 2026-08-17 — E5 batch (0576, 0577)

- **0576**: pi watermark trip was upstream mapper symptom, not watermark bug — Spur-side fail-open guard added; root cause split to 0577. Lesson: when a guard fires on one source only, diff that source's mapper against its sibling (piSplit vs ompSplit) before touching the guard.
- **0577**: ts-libs release is LOCKSTEP — per-package tags do NOT trigger Publish; only aggregate `@gobing-ai/ts-libs-v*` does. Correct flow: `bun run drop-tags <v> --remote` → `bun run bump-ver <v> --push`. Per-package tag attempt silently publishes nothing.
- **0577**: spur-new deps: root `package.json` `workspaces.catalog` is the SSOT for `catalog:` refs; a `bun update <pkg>` alone re-resolves to the stale catalog pin (installed 0.4.33 while 0.4.36 was on npm). Bump the catalog entry + exact root pin, then `bun install`.
- **0577**: `task update <wbs> done` provenance gate needs a `task_run_links` row — `spur task run-link <wbs> --run-id <batch-run> --source dev-runall` records it without SPUR_PROVENANCE_OVERRIDE.
- **0577**: epoch-ms timestamps: verify expected ISO strings by computation, not intuition (test expected wrong date; mapper was right).

## 2026-08-17 — E5 batch (0578, 0580, 0579, 0581)

- **0578**: importer release is a two-surface atomic: bump catalog pins (`workspaces.catalog`) AND the ts-libs dep versions in the same commit, then `bun install` — a catalog-only bump leaves `bun update` resolving stale.
- **0578**: `history import` provenance header (`binary:` + resolved importer version) is the ground truth for which code ran — record it in the transcript before dry-run/write validation; a rebuilt CLI silently loses to a stale global `spur` on PATH.
- **0580**: role mapper classification is per-source: codex lifecycle records → `meta`, `developer` → `user`; verify per-source `distinct role` counts after a mapper change, not just totals.
- **0579**: a guard/metric change that touches an interface shape must update test fixtures in the SAME commit — 0579 added `spanExcludedSessions` to `TimeDecomposition` and left `derived.test.ts`/`render-forensics.test.ts`/`report-modes.test.ts` typecheck-broken on HEAD until 0581's gate run caught it. Pre-existing `noUncheckedIndexedAccess` failures (`spans[0]`) need the tuple-cast destructure (`as [SessionSpanRow]`), since Biome bans `!`.
- **0581**: additive artifact fields are the right extension vector — no schemaVersion bump for `topStepsByTokens`/`cacheWaste`/`stepSupport`; consumers treat absence as unknown, never fabricate.
- **0581**: the R2 structural scanner matches SQL by backtick-span, so a shared `STEP_SELECT` const (single-quoted!) still trips it when its `FROM history_message` text lands inside a span — inline projections per query, matching file convention.
- **0581**: raw (non-watermarked) sqlite reproduces the AC4 baseline exactly (2,478 / 354,130,045); the analyze path applies watermark exclusion (task 0550) so rendered numbers drift — record which plane a baseline was measured on.
- **0581**: edit-tool hazard repeated: `PUT N.=N` replaces, not inserts; and a replaced block leaves stale shifted lines below that must be CUT. Re-read the region after every batch edit.
Captured to `.spur/run/wrapup-learnings.md` (appended after the 0575 entry, same format).

Extracted working learnings from task **0587** grouped by date/WBS:

**Conventions**

- Refuse a harmful action at the earliest spine state that can observe it (`cmdPreflight`, pre-push) — preflight FAIL routes straight to `failed` before `push` fires; keep the later guard as defense-in-depth.
- Guard on the resolved base (`--base` override, else default) via one shared `resolveUpstream()` that feeds both refusal message and divergence output — two outputs can never disagree.
- Drive product changes through existing script surfaces: retarget `package.json`'s `check` (what CI runs) instead of touching the CRITICAL `.github/workflows/` path; drop not defer now-unneeded approval gates.

**Errors fixed**

- R3 as first written ("targeted intermediate rechecks, full gate on final") was unimplementable — `test-recheck` is one state whose `→ review` fires on `PASS`. Restructured as **probe-then-full**: only the full gate writes `PASS`, so the invariant holds by construction.
- Flipping coverage off red-gated the repo: `test-post-check`'s preset `extends: [quality]` pulls in `coverage-gate` reading `.coverage/lcov.info`. Fixed by filtering the fast script to `--rule every-export-has-tsdoc`.
- R5 split to 0588 — open-ended measurement blocked `done`, pinned the 5-R-item cap.

**Patterns**

- Non-fatal `run()` never `runOk()` for a normal-state condition; `0` fallback on non-numeric `rev-list --count`.
- When a git-stub fixture has a `*) exit 1` default, every new git call needs a stub case + fixture seed or the suite fails.
- Don't add a new engine action (`file.read.into-var`) — engine drops non-final `setVars` (0571); read in-shell instead.
- Prefer an under-inclusive probe (safe by construction — only falls through to existing behavior).

**Gotchas**

- Installed `~/.agents/scripts/sp/pr-reviewing.ts` ≠ in-repo source: `superskill install sp` rewrites the namespace prefix. Fix in-repo (SSOT); re-run install to deploy.
- Exact branch-name match is the contract; detached HEAD fails earlier in `preflightContext`.
- Re-derive line refs against the live tree — the original draft's `task-pipeline.yaml` refs were ~150 lines stale.
- Left recorded back-notes: `preflight` HELP text omits the new hard-fail (deferred); R3 shell has no automated test (AC6 smoke covers it).

## Feature A3 batch (2026-08-21) — working learnings

- **Promoting an internal spur-dev command to a public noun (0617):** the promoted code must pass the boundary rule gates that `scripts/` never saw — route output through the `CommandOutput` seam (no `console.*`), process spawn through `NodeProcessExecutor` (no `Bun.spawnSync`), and get a `runtime-boundaries` fs-io exemption for sync manifest reads (mirrors `task.ts`). A helper module that is not a command module must NOT live in `apps/cli/src/commands/` — the `cli-surface-parity`/`consistency` noun scan treats every file there as a noun (`release-ops.ts` had to move to `src/` root).
- **New CLI verbs must be documented in the `sp:spur-cli` facade + AGENTS.md + `04_DESIGN.md` noun tables simultaneously** — the `cli-surface-parity` and `consistency` tests fail otherwise (hyphenated verbs like `bump-ver` previously weren't parsed by the consistency regex; fixed to `[\w-]+`).
- **Task-corpus line anchors shift when you edit a heavily-cited source file.** Every doc/TSDoc edit to `task-check.ts`/`feature-check.ts`/`markdown-document.ts` shifted `file:line` citations in many task files; the two-sided `corpus-check` surfaced them as `L4.anchor-subject-mismatch` NEW findings — repoint via `spur task update --section` in the same commit.
- **New structural finding codes fire on pre-existing corpus debt.** Adding `L2.heading-level`/`L2.section-order`/`L3.requirements-checkbox` flagged ~315 legacy files (non-checkbox R-items, `##`-level sections). Baseline them with a real reason ("pre-existing structural debt — repair with `--fix`"); the two-sided baseline means they go STALE and get pruned once `--fix` clears them.
- **Canonical section order is template authority.** `TASK_CANONICAL_SECTIONS` had `Solution` before `Root Cause`, but the `issue` template (and every issue task) puts `Root Cause` first — the section-order check fired on ~200 tasks. Fix the domain order, not the corpus.
- **`task record` clobbers hand-written Testing/Solution with an auto-generated verdict UNKNOWN + change-map** when run before the verdict artifact exists — write `.spur/run/<wbs>-verdict.json` first, then restore the sections.
- **Change-map table rows in Solution** must be one `file:line` per row — a ·-joined paragraph makes each anchor's "subject" the other anchors and trips `L4.anchor-subject-mismatch`; paths with `_` (`cmd_*.md`) can never match their cited line and must be dropped from the table.
- **`--fix`-style structural repair engines** are best implemented as pure string transforms (frontmatter split + code-fence-aware heading scan) so the byte-identical no-op property is free.
- **`spur workflow show`** renders the *resolved* definition, not the YAML text; both engine kinds (state-machine + transition-flow) discriminated on `kind`; mermaid ids need escaping; empty edge labels should be omitted (`A --> B`).

Doc drift repaired in constitutional order: append-only ADR-050/051 amendments, architecture sync, detail-first satellite updates, then the `04` index/surface projection.

Files: [00_ADR.md](/Users/robin/xprojects/spur-new/docs/00_ADR.md:439), [03_ARCHITECTURE.md](/Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md:531), [04_DESIGN.md](/Users/robin/xprojects/spur-new/docs/04_DESIGN.md:40), [lifecycle-projection-integrity.md](/Users/robin/xprojects/spur-new/docs/design/lifecycle-projection-integrity.md:1).

Verification: 354 targeted tests passed; typecheck passed; diff/frontmatter/index checks passed; live CLI help matches. Full lint is blocked by 148 unrelated errors in the concurrent 0626–0629 prototype files. No task/feature corpus writes or git-index operations were performed.

## 2026-08-21

### Task 0625

#### Conventions

- Converge authoritative lifecycle state and derived projections at the application-service seam: an applied `syncFeature` hop refreshes the same feature’s `## Tasks` region.
- Require explicit write breadth for public commands: `spur feature refresh --feature <id>` is scoped, `--all` opts into the broad sweep, and the bare form exits 2.
- Keep the per-task gate fast. Run the corpus-aware `spur-check-new` once after an applied feature transition instead of adding the corpus sweep to every task loop.
- Reconcile every new or widened finding against `config/corpus-baseline.json` by key and severity in the implementing change; warning-first is appropriate when historical migration is intentionally deferred.

#### Errors fixed

- Feature transitions could arm feature-level findings while running only the corpus-blind fast gate; wrap-up now observes the corpus-aware gate after an applied sync.
- Feature status and its generated task roster were maintained by separate verbs; applied sync now refreshes the touched roster automatically.
- A record-generated hollow Testing table could survive in a done task; `L4.testing-verdict-stub` now reports it.
- Prose-free Solution change-map rows produced no subject tokens, allowing drifted anchors to pass; subject tokens now fall back to the cited path basename.
- Dogfood evidence used raw substring matching, allowing incidental feature-ID matches; filenames now require a delimited ID segment.
- Bare `feature refresh` silently rewrote unrelated feature rosters; broad mutation now requires `--all`.

#### Patterns

- Presence is not proof. Validate projected content and identity, not merely that a section, anchor, or filename exists.
- Fix recurring caller drift by deepening the owning service invariant, not by teaching every pipeline caller to invoke a second repair verb.
- A broad default that mutates many corpus files should carry an explicit breadth token.
- Documentation must be transcribed from live code and tests. Task prose is evidence, not authority, when it contradicts implementation.

#### Gotchas

- The wrap-up corpus gate is observational, not enforcing: it prints PASS/FAIL but exits 0. It prevents silent red state; it does not block completion automatically.
- Post-sync roster convergence occurs only when `appliedHops.length > 0`. A no-op sync does not repair an independently stale roster; use scoped `feature refresh`.
- Passing both `--feature` and `--all` is not rejected by the current CLI; `--feature` determines service scope. Do not document mutual exclusivity until it is enforced.
- Path fallback includes a plain basename token: `workflow.ts` becomes `workflow`. The task’s Solution prose claiming whole basenames are excluded is stale.
- Keep YAML comments outside folded `>-` shell strings; folding can place `#` on the same logical line as the next statement and comment it out.
- `featureGateCmd` executes through `sh -c`; treat it as trusted operator/project configuration and never interpolate untrusted input.

## 2026-08-24 — F84 batch 0643/0644/0645 (Features board UI refactor)

- **`spur task verdict --from-answer` regenerates the verdict JSON from the answer file** — manual `jq` edits to the artifact are clobbered. Key rows AC-N (F84 scenario aliases) *in the answer file itself* or the L4 feature gate reports `L4.scenario-unverified`; a bare R-id row is cosmetic-pass but credits no scenario.
- **`spur task update --section X --from-file` replaces the WHOLE section** with the file content — never pass the full task file (it re-embeds the frontmatter/whole doc into the section and can eat the `#### Out of scope` sub-block). Extract the exact section span before applying.
- **Done-gate `L3.review-priority-table`** wants a P1–P4 table with at least one substantive non-placeholder row; bare `| P1 | — | — | — |` scaffold fails.
- **Solution section anchors must name the requirement's subject.** The L4 anchor gate parses the cited line and rejects anchors whose content lacks the requirement tokens (e.g. the glass-bar class string) — point the anchor at the exact implementing line, not the file head; test-helper rows must cite the helper's own line.
- **Reviewer-agent model quota (zai-cn/glm-5.3) is a real failure mode** — 429 weekly/monthly limit. Fall back to inline review/verify in the host session; the pipeline's proof artifacts (answer file, verdict, sections) carry the evidence either way.
- **`spur task record --transition testing` and `--as done` run the shell guard** — L4 Solution anchor + Requirements checkbox-marker checks are real gates, not decoration; fix sections, then re-record (idempotent-ish: `Testing written, 0643 → testing` style lines).
- **feature-sync-bounded hops chain** (backlog→active→verifying→done) once all linked tasks are terminal and verdict rows match scenarios — the batch-once wrap transition is automatic.

## Learnings — 2026-08-25 (batch F72: 0663 shell, 0664 cards)

- 0663 (Tasks shell): Solution change-map anchors go stale easily — re-derive `file:line` AFTER every source edit (doc-comment moves shift lines), and cite lines whose content literally contains the row's backticked symbol (L4 subject-mismatch is a hard error; missing-file is a warning).
- Verdict artifacts must key requirement rows by the FEATURE scenario titles (`R1 — <title>`), not task-local requirement numbers — `normalizeTitle` strips the `R\d+` prefix so only full titles match `L4.scenario-unverified` coverage (feature-check `isScenarioVerified`).
- `--agent inline` + a task > 5 R-items: the size-precheck R3 capability gate blocks on tier `standard` even after raising caps — under inline there is no subprocess executor, so run the size precheck without `--executor` (faithful to inline) and raise `maxImplementReqs`.
- Lifecycle guards re-run `spur task check` at `testing`; the A3 dogfood ordering — verdict artifact BEFORE `task record` — is load-bearing, and `record` backfills Testing from the verdict (PASS rows), not hand-authored prose.
- pi-lens hooks can autofix the MAIN tree during a worktree batch (wrong-tree hazard); verify paths via `git status` in both trees before WT-4 merge. Don't `pkill -f` broad patterns inside a batch (killed the operator's `spur serve` instances; restart with exact `--cwd/--port/--no-open` args).
- 0664 (cards): the `.task-kanban` timestamp baseline is already `spur-text-muted`, so the staleness "tint" lands as the dimmer `spur-text-faint` step of the same token ladder — never change the R5-protected baseline.

## F93 learnings (2026-08-25)

- **F93/0671** — Testing-section coverage parser (`parseTesting`) + canonical `VerifyVerdict` convergence. Key: renderTesting now takes the canonical type so `parseTesting(renderTesting(v))` is type-exact in canonical status space; legacy `parseVerdict`/`readVerdict` converge to canonical with a lenient `normalizeRowStatus` that preserves unrecognised statuses as-read (never defaulted).
- **F93/0672** — completion-gate fallback: when `<wbs>-verdict.json` is absent, feature-check derives coverage from the tracked `## Testing` section via `parseTesting`; artifact stays authoritative; `L4.evidence-not-recoverable` named state for evidence that predates durable recording.
- **Anchor lesson (0671/0672)**: L4 anchor-subject-mismatch fires when Solution/Testing citations point at stale line numbers or carry multiple citations per cell. Fix: compute `file:line` fresh at write time, one citation per row, backtick the exact symbol (underscore form for `L4_EVIDENCE_NOT_RECOVERABLE`).
- **Section-update gotcha**: `spur task update --section Requirements --from-file <(awk ...)` with a wrong header regex wipes the section. Use the exact header (`### Requirements`, not `## Requirements`).

# Wrap-up learnings — feature D7 (tasks 0695, 0696)

## 2026-08-27/28 — task 0695 (kind-aware workflow todo renderer, `spur workflow show --format/--json`)

- **Premise verification reshaped the design before implementation.** Refine-time checks against the tree found all 11 `config/workflows/` definitions are `kind: state-machine` (zero transition-flow), so topological ordering was dropped outright and feature scenario R2 was retitled before any task referenced it. Verify design premises mechanically against the tree during refine — a Kahn sort written for a kind nothing uses is speculative generality with a failure mode (cycle handling) nobody needs.
- **Bidirectional doc gates dictate task scope.** `plugins/sp/tests/cli-surface-parity.test.ts` compares `spur-cli/references/workflows.md` bidirectionally against live `workflow show --help`, so the reference row edit had to move from 0696 into 0695 — otherwise 0695 could not go green on its own, violating commit-per-task. When a gate compares a doc against code in both directions, the doc edit belongs to the task that changes the surface, not to a follow-on task.
- **Freeze the cross-task contract in the producer's Design.** 0695 froze the command string (`spur workflow show <file> --format todo --json`), the JSON envelope, and the `WorkflowStep` field names, and 0696 treats them as read-only input ("if they changed, re-read the producer's Design, don't invent a reconciliation"). Naming things after both tasks exist is how two docs drift.
- **Byte-identity is provable, not assertable.** R1 (default output unchanged) was verified by stashing HEAD, capturing the pre-change `show` output (2936 bytes), and diffing — empty. A renderer rewrite built on a shared `buildWorkflowSteps` kept `renderRunPlan`'s `plan: a → b → c` string identical because the builder preserves declaration order.
- **Marker semantics frozen as an algorithm, not prose.** `loopBack` = some incoming edge whose source declares at-or-after the target (self-loops included); `conditional` = at least one incoming edge and every one guarded, never on the initial step. Freezing these in Design made the CLI test, the unit test, and the doc description agree without negotiation.
- **Error parity by construction.** Unknown `--format` fails fast before file resolution (exit 1, stderr names both values); not-found and schema-invalid branches are shared by all formats, so "identical message for every format" is structural, not a per-format promise.
- **Rejected shapes are part of the record.** The D7 idea gate rejected a boolean `--todo` flag, a separate `todo` verb (flag-not-action: it would duplicate `resolveWorkflowDef`/error branches for an encoding change only), and output caching (single-digit-ms parse, pure render). Recording rejections at the gate stops them being re-proposed later.
- `renderWorkflowMermaid` stayed in `apps/cli` — the single-builder rule was scoped to the plan/todo step sequence only; forcing the diagram renderer through the builder would couple two output models for no benefit.

## 2026-08-28 — task 0696 (route inline pipeline driver to the todo projection)

- **A descriptive procedure in a reference doc is a renderer doing LLM work.** The inline driver's step 4 made the model read `task-pipeline.yaml` and *infer* state order/terminality/pause every run; `--format todo --json` turns inference into read operations. Look for instructions that make the model derive what a deterministic tool can emit.
- **Narrow the win; don't overclaim it.** Layer 2 (the active state's `onEnter` actions) stays on the step-1 YAML parse because `steps[]` carries ids and markers, not action bodies — the driver stops *deriving* the state list, not reading the file. The reference explicitly must not claim otherwise.
- **`conditional` is not a prediction.** With no `--vars`, the marker means "entered only through guarded transitions", never "will be skipped" — consumer docs must not reinterpret markers as execution forecasts.
- **A sweep's empty/out-of-scope result still gets recorded.** R3's `rg` sweep over `plugins/sp/**` for other hand-derivation instructions found five residual hits, each classified (authoring-order guidance, layer-2 interpreter, team-spec naming, a return-type argument) and recorded in `### Solution` — an unrecorded sweep is indistinguishable from a skipped one.
- **Verify untouched means untouched.** The rewrite was checked by diff: only the Layer 1 and Source-of-truth bullets changed; steps 1–3, 5, and the refresh cadence stayed byte-identical.
- **Don't restate the producer's contract in the consumer.** The rewritten reference names the command and field names and points at the CLI; repeating marker semantics or ordering rules in a second doc is the drift this task removes.

## 2026-08-27 — doc-sync stage (this wrap-up)

- **ADR-051 consent records live in `00`, not only in the derived consent table.** Tasks 0625 and 0683 each added a dated `Amendment` under ADR-051; 0695 recorded its consent only in `docs/design/harness-surface-governance.md` §4. Repair order (constitution §7) puts the authoritative doc first: the amendment was appended here, citing the satellite.
- **§4.5 rule 5 reaches landing tasks, not just wrap-ups.** The satellite's consent table gained the 0695 row but the `04` §0 index row still said "current through 0625" — detail-first, then index, same change-set, applies to whoever edits the satellite.
- **Behavior-identical refactors don't open `03`.** `03_ARCHITECTURE.md` had zero findings: no module boundary, data flow, or invariant changed, so §6.4 rule 4 (mechanism replacement) doesn't trigger even though `renderRunPlan` was rebuilt on a shared builder. Zero-finding audits still list the checks that returned zero.

<think>OK. So ADR-083 (lines around 1370-1450) describes the matcher behavior pre-0714. It says:
> "The matcher (`citedLinesNameSubject`, `extractSubjectTokens`, the cited-window slice in `checkLineAnchors`) stays byte-for-byte unchanged"

But task 0714 R1 *did* change `checkLineAnchors` (and `extractPathSubjectTokens` was deleted).

This is a potential drift issue but it's complicated. The ADR-083 was about NOT changing the matcher as part of the baseline reconciliation. Task 0714 changed it via F91 ownership ("Feature F91 owns the matcher"). So this isn't really drift — it's an ADR amendment situation.

Looking at this more carefully, this is actually a T1 trigger — task 0714 made changes to the matcher mechanism that should have an ADR entry. But task 0714's R4 says:
> Set task 0714's AC altitude to `task-local`, update the task-check surface documentation for R1, and leave the F95/F91 shipped contracts intact: no new finding code, CLI noun, verb, flag, or severity change.

So this is a NARROWING of the matcher, not a new finding code or severity change. Task 0714 itself says it does NOT make a new decision — it just narrows the matcher's heuristic without changing its public contract.

But wait, the constitution's ADR rule says (§6.1 rule 6):
> Before any code that contradicts an ADR: the superseding entry lands first (§5 row 2).

Task 0714 didn't contradict ADR-083 — ADR-083 said the matcher stays unchanged *in that specific reconciliation campaign*. Task 0714 is doing a different campaign (post-F95 reconciliation), and F91 owns the matcher.

Actually, looking more carefully at ADR-083, it says "F91 owns the matcher". F91 is "done". So technically task 0714 is doing follow-up work to F91, not contradicting ADR-083.

But there might be a case for an ADR amendment. Let me look at the §3 of 03_ARCHITECTURE.md to see if there's drift there too.

Actually let me also check if docs/03_ARCHITECTURE.md has any stale references to checkLineAnchors or anchor subject matching.]<]minimax[>[<tool_call>
]<]minimax[>[<invoke name="read">]<]minimax[>[<path>/Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md]<]minimax[>[</path>]<]minimax[>[<offset>570]<]minimax[>[</offset>]<]minimax[>[<limit>80]<]minimax[>[</limit>]<]minimax[>[</invoke>
]<]minimax[>[</tool_call>

## 2026-08-29

### 0716 — Database single-flight for history refresh producers

- Unique-index migration pattern (0027_spur_cli_history_refresh_active_unique): when tightening a coalescing index, drop the old pending-only index, deterministically retire superseded duplicates FIRST (keep oldest survivor by created_at ASC, id ASC; demote the rest to status='failed' with audit last_error, processing_at=NULL), then create the replacement covering status IN ('pending','processing'). The migration must never depend on ambient row order.
- Fresh-DB vs migrated-DB duality: the base schema already carries the new index, so the migration runner journals 0027 but skips execution when queue_jobs doesn't exist yet (runner skip guard); keep the drizzle/ SQL mirror in lockstep.
- enqueueCoalesced gained a third outcome: a processing row found (pre-scan or claimed between read and update) returns {status:'already-running', jobId, payload}; a bounded 3-attempt loop throws loudly on exhaustion (enqueueCoalesced: <type> stayed active past 3 attempts) instead of returning a fake outcome. Merge semantics: earliest windowStart, latest windowEnd, full dominates incremental; an immediate join only shortens due time (min(existing, now)), never delays an earlier due.
- Closed outcome vocabulary surfaced end-to-end: enqueueHistoryRefresh union disabled|enqueued|coalesced|already-running (manual trigger ungated + immediate; schedule gated on history.refresh.schedule_minutes); Board contracts narrowed to a strict answer grammar z.enum(['queued','coalesced','already-running']) — enum verdicts at the API boundary beat stringly outcomes.
- Emit-side observability: maybeTriggerHistoryRefresh emits history.refresh.enqueued with source/renderer/trigger/triggerId/jobId/coalesced/outcome/windowStart/windowEnd/severity, best-effort only (stderr warning; never changes the CLI exit code).

### 0717 — Isolated child-process execution for queued refreshes

- Parent→child env-contract design: SPUR_HISTORY_REFRESH_CONTEXT carries the serialized, validated payload; parseHistoryRefreshContext returns null when the env is absent (interactive history daily unchanged) and throws on malformed JSON/shape → CLI exits 1 BEFORE EventBus/ledger/import creation, so a bad contract can never emit partial history.*rows. The child owns all history.* emission; the parent server emits none (no duplicate events).
- Strict payload gate: the queue handler unwraps ONLY job.payload via validateHistoryRefreshPayload; a whole queue envelope arriving as payload fails the attempt — kills the envelope-drift bug class. Validation runs before any spawn.
- DI seam for spawnability: HistoryRefreshJobDeps {cwd, invocation, executor} — the child opens its own DB/agentConfig from cwd (shared WAL DB + 5s busy timeout preserved, contention behaviorally tested); executor injection keeps ProcessExecutor mockable.
- PATH-independent re-invocation: resolveSpurBin() returns "<execPath> <mainModule>" at serve bootstrap and flows into startServer as optional spurInvocation (omission degrades to a run-time split failure, keeping existing callsites compiling); splitLaunchCommand splits argv only — no shell string evaluation (accepted ceiling: a space inside a single token's path; argv-only is the injection-safety win).
- Child command: "<leading args> history daily --json --json-envelope", awaited via executor.run in the project root; output bounded at HISTORY_REFRESH_MAX_OUTPUT = 1 MB; spawn failure / non-zero exit / invalid JSON / wrong {ok:true,data} shape all throw and map onto the existing queue retry state — retry/failure ownership stays with the queue consumer; the handler never converts failure to success.

### wrap-hop doc-audit notes

- docs/design/event-tracking.md emitter path:line refs are approximate audit-baseline refs (row 36 cites :47, actual emit :41 since 2026-08-14) — do not "fix" them during feature drift passes unless the batch actually moved the code.
- ADR built-status convention: flip "Accepted (design)" → "Accepted" via an in-place Status edit plus a dated > **Amendment (date).** Built: block naming the tasks (ADR-056 precedent; constitution §6.1 rules 3/5/8); never rewrite the decision body.

Done. Summary:

**Doc-evolve wrapup (task 0720) — drift audit + repair**

- Ran a §7 drift audit scoped to 0720's change (a plugin skill-reference + contract-test change; no public CLI surface). Only one verifiable factual drift in the scoped set: `execution-batch.md` line count in `docs/design/dev-spine-cost-and-drift.md` (claimed 799, actually 956).
- **Repaired:** `docs/design/dev-spine-cost-and-drift.md:66,69` — refreshed the spine-routing counts (execution-batch 799→956, execution-workflow 361→368, inline-pipeline-driver 130→172, subtotal ~1,645→~1,851) plus a dated correction note flagging the rest as a 2026-08-15 snapshot.
- **Zero drift:** `docs/00_ADR.md` (no decision reversed — R2d no-replay is consistent with ADR-026/048, no public API change), `docs/03_ARCHITECTURE.md` (0720 touches no described mechanism; corpus-check claims reflect the untouched command), `docs/04_DESIGN.md` (no new surface; §7.8 pointer to execution-batch.md still accurate), and `run-record-contract.md` (0720's new artifact family postdates the 0598 analysis; no contradiction — noted, not edited).
- No task/feature corpus touched; satellites carry no frontmatter so no §4.3 bump applied.

**Artifact:** `/Users/robin/xprojects/spur-new/.spur/run/wrapup-learnings.md` written (learnings from 0720, grouped by date + WBS).

---

# Wrap-up Learnings — task 0720

## 2026-08-30 · WBS 0720 — Fix E31 integration friction (orphaned serve daemons, corpus gate cost, R2d verdict disposition)

### Conventions (what to keep doing)

- **Evidence persistence precedes destructive cleanup.** A worktree batch persists its report and per-task verdict JSONs to the invoking tree (`.spur/run/worktree-<marker-id>-batch-report.md`, `.spur/run/worktree-<marker-id>-verdicts/<wbs>-verdict.json`) before any worktree removal — so a green batch can never destroy its own evidence.
- **Single ownership of lifecycle state.** Committed task files own lifecycle status; persisted invoking-tree artifacts own batch/verdict evidence. No post-merge `task update`/`task record` replay, no `task_run_links` import, no timestamp-only corpus churn.
- **Reuse the existing identity scheme.** Marker-id namespacing (`worktree-<marker-id>-*`) gives collision-free artifact identity — no new public flag or DTO needed for a new artifact family.
- **Reuse mode still persists the Step 5 report** even though it keeps its operator-owned tree.
- **Verify-only is a legitimate task outcome** when a guardrail already exists (R2: `bun run corpus-check` already the corpus-only fast path; zero-diff on `package.json`/`AGENTS.md` was the pass condition).
- **Fail-closed over fail-open:** a surviving holder routes to WT-5 with worktree + branch retained, halts, and reports PID (mandatory) + listening port (best-effort) before any prune/remove/branch delete.

### Errors fixed (root causes)

- **Orphaned daemons defeat worktree removal (R1):** serve proof daemons (PPID 1, ports 3000/3005) held the removed worktree as CWD → `git worktree remove` ENOTEMPTY, `rm -rf` os error 66, while `git worktree prune` had already deregistered the tree — three confusing partial states. Fix: exact-absolute-path `lsof -t +D` holder enumeration, TERM → bounded 6×1s wait → KILL survivors → re-query; only an empty set proceeds to `git worktree remove` + `git branch -d`.
- **Quoted `$SURVIVORS` broke KILL for multi-PID sets:** `kill -KILL "$SURVIVORS"` passes a newline-separated PID list as one argument, so KILL never fires for ≥2 survivors — exactly the canonical E31 case. Unquote, mirroring the correct TERM line.
- **`lsof` enumeration semantics:** `-t <dir>` matches only the dir; `-t +D <dir>` walks the tree and matches any open fd under it (over-matches CWD holders but errs toward removal success). The holder-scope comment must describe the enumeration it sits on, and `+D` is a full-tree walk — with node_modules present the bounded wait bounds *iterations*, not wall-clock.
- **Post-merge gate cost (R2):** `spur-check-new` runs the full ~6766-test suite (~126s) plus corpus sweep; re-running it after a baseline-only JSON fix re-runs everything. `bun run corpus-check` is the corpus-only fast path and should be the iteration loop for corpus-only changes.
- **R2d lifecycle replay (R3):** `task record` after files were already merged as `done` wrote `updated_at`-only churn and never persisted the copied verdicts as `task_run_links`; verdict JSONs under the worktree `.spur/run/` were effectively discarded on worktree removal (only survived because manually copied first).

### Patterns (what worked)

- **Static contract pins over prose:** extend `execution-batch-contract.test.ts` with 4 new pins (11 total, 38 expects) covering the TERM/wait/KILL/re-query sequence, the fail-closed empty-set gate, and the absence of replay instructions (`not.toContain('Re-sync')`, `not.toContain('task update <wbs>')`, `not.toContain('spur task record <wbs>')`).
- **Negative/absence pins** assert what must *not* regress (one-shot `xargs` kill, replay instructions) — cheap insurance on an executable orchestration contract.
- **Repoint shifted anchors in the same commit** when insertions move referenced line ranges (References anchor drifted off the R2d paragraph after edits).
- **Fix in the contract, not the caller:** `execution-batch.md` is the SSOT the inline batch driver reads; the two-file fix closed the real failure boundary without touching runtime app code.

### Gotchas (watch out next time)

- **PID-reuse TOCTOU** between lsof enumeration and KILL (~1s window) is a pre-existing, accepted residual risk for a spec contract.
- **Negative global pins can false-trip** on future unrelated prose — accepted per the mandated absence pins.
- **Reuse-mode code block has no inline WT-4a persistence callout**; the Step 5 paragraph is SSOT and explicitly covers reuse mode — don't add a duplicate.
- **`kill` failures must not be ignored** and one unverified signal is not cleanup — the bounded TERM→KILL sequence with re-query is the minimum.
- **Never repair timestamp churn with `git checkout`** — that fixes the symptom, not the no-replay contract.
- **`+D` over-match is fail-safe** (errs toward removal success), but comment wording must not claim it is CWD-only.

## 2026-08-29 — feature A6 batch (0703–0712, runall inline driver)

### 0709 — escalation packets

- Bun's `coverageThreshold` (root bunfig) is enforced **per file**: a new untested helper in `apps/cli/src/commands/workflow.ts` dropped funcs to 88.46% and failed the whole suite with rc=1 and "0 fail" — the only tell is the coverage table. When adding functions to big CLI command files, add/extend a CLI e2e test in the same change.
- Swallow-style `.catch(() => undefined)` arrows count as uncovered functions; prefer a try/catch inside the helper returning `undefined` (zero extra funcs) over per-call-site arrows.
- Redaction split: identifiers get length-only `boundId` (SECRET_PATTERN `sk-[a-z0-9_-]{8,` mangles ids like `task-pipeline` → `ta[REDACTED]`); operator free text gets `bounded()` (redact + truncate).
- Async dedupe must reserve **synchronously before the first await** (tripwire + failed-finalize interleave otherwise); release the reservation on projection failure so a later trigger retries.
- Event catalog is a two-sided doc gate: new `SYSTEM_EVENT_NAMES` entries need presenters AND §11 matrix rows in `docs/design/event-tracking.md`.
- `diagnostic`-tier events are invisible under default CLI taps (system-event-tap skips them) — a "never silent" failure path needs tier `default` with `metadata-only` payload.

### Batch driver mechanics

- `git diff --` excludes untracked files — `git add -N` every batch-new source/test file before capturing implement diffs.
- sqlite `artifacts.run_id` FK → insert the runs row before projecting artifacts; `db.queryAll` is async (always `await`).
- Pipes eat exit codes under `sh -c`: capture with `>/tmp/f 2>&1; echo rc=$?`.
- Per-task diffs in a one-branch batch are cumulative overlays (later tasks' diffs include earlier tasks' hunks in shared files) — reviewers must be told this up front to avoid false "commit per task" findings.
- pi-lens "0 issue(s) must be fixed" banner with zero issues is benign; green CLI gates are authoritative.

## 2026-09-02 — Feature E9 skill-call loading band (0735–0737, runall inline driver)

This batch adds the skill-load data plane end to end: the `history_skill_call` derived table, the importer extraction that populates it, and the Summary-tab skill-load breakdown backed by a materialized rollup. The cross-cutting thread is **cross-repo (ts-libs) upstream work + a published-version release dependency + one migration-index test sweep**.

### 0735 — Add `history_skill_call` derived table

- **The importer (not Spur) owns the schema.** 0735's real work is the frozen `history_skill_call` DDL + `SkillCall` type + DAO typed-column map in `@gobing-ai/ts-llm-jsonl-importer` (the `ts-libs` monorepo). Spur only consumes the published build via the lockstep `@gobing-ai/ts-*` pin bump. Don't look for importer files under the Spur monorepo `packages/` — the source of truth is the sibling repo `~/xprojects/ts-libs`, `packages/llm-jsonl-importer`.
- **Every `history_*` table must join `HISTORY_RESET_TABLES`.** After bumping the importer pin, the drift-guard test `packages/domain/tests/analytics/history-reset.test.ts` ("table list covers every history_* table the migrations create") fails until the new table is added to `packages/domain/src/analytics/history-reset.ts`. A lockstep bump alone is never "no Spur-side change needed" — the reset registry is Spur-side and must be extended.

### 0736 — Populate `history_skill_call` during import

- **The publish gate is real.** A release exists in two places: the repo commit and the published npm version. ts-libs HEAD `07eae3f` (the extraction) was a **descendant** of the `0.4.53` release commit — so published `0.4.53` did **not** contain the extraction. Consuming a version requires a NEW release from the feature commit, not just a higher number already published.
- **Partial lockstep releases break type coupling.** The operator published 7/8 `@gobing-ai/ts-*` at 0.4.54, leaving `ts-rule-engine` at 0.4.53. `ts-rule-engine`'s `.d.ts` embed `ts-infra` types and `ts-infra@0.4.54` changed a private `syncHandlers` field — so infra and rule-engine MUST be the same version. Mixed pins (infra@0.4.54 + rule-engine@0.4.53) fail typecheck with "Types have separate declarations of a private property 'syncHandlers'" and two co-resident `ts-infra` copies. The fix is a full lockstep: get `ts-rule-engine@0.4.54` published, pin all 8 identically.
- **Bun caches the packument.** After a version is published, `bun install` may still fail to resolve it ("No version matching ^x.0 found, but package exists" / "failed to resolve") because the packument cache is stale. Clear it: `rm -rf ~/.bun/install/cache/@gobing-ai@ts-*` then reinstall. `bun pm view` (tarball API) may already see it while the resolver does not.

### 0737 — Summary tab skill-load breakdown + materialized rollup

- **Migration-index tests are a fixed sweep.** Adding a migration (`0032_spur_cli_history_board_skill_5m`) requires updating `packages/domain/tests/dao/migrations.test.ts` in **five** ways: the array `toHaveLength(32→33)`, add the `[32]` id expectation, and the four apply-count assertions (28→29, 31→32, 23→24, 10→11) that assume the old migration count. Miss any and `spur-check` fails with an unrelated-looking "db migrations" failure.
- **A new rollup joins the reset set AND the migrate sweep.** `history_board_skill_5m` must be added to `HISTORY_RESET_TABLES` too (same rule as 0735).
- **AC5 stale-rollup → never silent-empty.** `computeSummaryExtras` read the skill rollup unconditionally, so a stale/never-analyzed DB returned "No skill activity" for skill rows that exist — a silent-empty. The design forbids a direct `history_skill_call` scan in the request path, so the approved fix is to **flag freshness** rather than recompute: add `skillBreakdown.fresh: !exact` (the `exact` flag already distinguishes the not-fresh/exact path), and the UI renders a "run history analyze" state when `fresh === false`. This is a contract-shape change → `fresh: z.boolean().default(true)` — so every fixture/producer that constructs `skillBreakdown` must add `fresh` (service, mock, web test fixtures, the stale-path expectation).
- **Adding a required contract field breaks equality tests.** `history-analysis-service.test.ts` compares pre-refresh (not-fresh, `fresh:false`) vs post-refresh (fresh, `fresh:true`) summaries with `toEqual`; the freshness flag is genuine metadata and legitimately differs. Normalize it in the test (`withoutFresh`) rather than weakening the assertion — the numeric-equality intent is preserved.
- **Verify-answer schema is the host's to reconcile.** The verify subagent is prone to writing a rich-but-non-canonical answer: 0737's first attempt was canonical (good), but 0735/0736 wrote answers that failed `verify-answer-lint` (duplicate `Verdict:` line; `**Verdict:** PASS` bold form; missing per-requirement R1-R6 rows). The host must reformat into the canonical `Verdict: PASS` line + `| Req | Status | Evidence |` + `| AC | Status | Evidence Type | Evidence |` tables before `spur task verdict --from-answer`, or the deterministic verdict derivation is poisoned.

### Batch-driver mechanics (this run)

- **Bump-then-regen the lockfile.** `bun install --frozen-lockfile` fails after a pin change ("lockfile had changes, but lockfile is frozen"); run `bun install --ignore-scripts` (no frozen) to save the regenerated lockfile.
- **`bun run spur-check` is ~2 min; probe with `bun run lint` first.** The probe (biome + typecheck) catches format/type drift in seconds; only run the full gate once the probe is green.

### Getting from the run

- **The `skill` dimension and `SkillCall` extraction are strictly additive** — claude native `Skill` tool_use is preserved as a `history_tool_call` row AND emitted as `history_skill_call` (287 rows in the real corpus), so no regression in message/tool-call counts. The ledger invariant holds: `history_message + history_tool_call + history_skill_call == history_import_ledger`.

## 2026-09-02 — Feature E9 skill-call loading band (0735–0737, runall inline driver)

This batch adds the skill-load data plane end to end: the `history_skill_call` derived table, the importer extraction that populates it, and the Summary-tab skill-load breakdown backed by a materialized rollup. The cross-cutting thread is **cross-repo (ts-libs) upstream work + a published-version release dependency + one migration-index test sweep**.

### 0735 — Add `history_skill_call` derived table

- **The importer (not Spur) owns the schema.** 0735's real work is the frozen `history_skill_call` DDL + `SkillCall` type + DAO typed-column map in `@gobing-ai/ts-llm-jsonl-importer` (the `ts-libs` monorepo). Spur only consumes the published build via the lockstep `@gobing-ai/ts-*` pin bump. Don't look for importer files under the Spur monorepo `packages/` — the source of truth is the sibling repo `~/xprojects/ts-libs`, `packages/llm-jsonl-importer`.
- **Every `history_*` table must join `HISTORY_RESET_TABLES`.** After bumping the importer pin, the drift-guard test `packages/domain/tests/analytics/history-reset.test.ts` ("table list covers every history_* table the migrations create") fails until the new table is added to `packages/domain/src/analytics/history-reset.ts`. A lockstep bump alone is never "no Spur-side change needed" — the reset registry is Spur-side and must be extended.

### 0736 — Populate `history_skill_call` during import

- **The publish gate is real.** A release exists in two places: the repo commit and the published npm version. ts-libs HEAD `07eae3f` (the extraction) was a **descendant** of the `0.4.53` release commit — so published `0.4.53` did **not** contain the extraction. Consuming a version requires a NEW release from the feature commit, not just a higher number already published.
- **Partial lockstep releases break type coupling.** The operator published 7/8 `@gobing-ai/ts-*` at 0.4.54, leaving `ts-rule-engine` at 0.4.53. `ts-rule-engine`'s `.d.ts` embed `ts-infra` types and `ts-infra@0.4.54` changed a private `syncHandlers` field — so infra and rule-engine MUST be the same version. Mixed pins (infra@0.4.54 + rule-engine@0.4.53) fail typecheck with "Types have separate declarations of a private property 'syncHandlers'" and two co-resident `ts-infra` copies. The fix is a full lockstep: get `ts-rule-engine@0.4.54` published, pin all 8 identically.
- **Bun caches the packument.** After a version is published, `bun install` may still fail to resolve it ("No version matching ^x.0 found, but package exists" / "failed to resolve") because the packument cache is stale. Clear it: `rm -rf ~/.bun/install/cache/@gobing-ai@ts-*` then reinstall. `bun pm view` (tarball API) may already see it while the resolver does not.

### 0737 — Summary tab skill-load breakdown + materialized rollup

- **Migration-index tests are a fixed sweep.** Adding a migration (`0032_spur_cli_history_board_skill_5m`) requires updating `packages/domain/tests/dao/migrations.test.ts` in **five** ways: the array `toHaveLength(32→33)`, add the `[32]` id expectation, and the four apply-count assertions (28→29, 31→32, 23→24, 10→11) that assume the old migration count. Miss any and `spur-check` fails with an unrelated-looking "db migrations" failure.
- **A new rollup joins the reset set AND the migrate sweep.** `history_board_skill_5m` must be added to `HISTORY_RESET_TABLES` too (same rule as 0735).
- **AC5 stale-rollup → never silent-empty.** `computeSummaryExtras` read the skill rollup unconditionally, so a stale/never-analyzed DB returned "No skill activity" for skill rows that exist — a silent-empty. The design forbids a direct `history_skill_call` scan in the request path, so the approved fix is to **flag freshness** rather than recompute: add `skillBreakdown.fresh: !exact` (the `exact` flag already distinguishes the not-fresh/exact path), and the UI renders a "run history analyze" state when `fresh === false`. This is a contract-shape change → `fresh: z.boolean().default(true)` — so every fixture/producer that constructs `skillBreakdown` must add `fresh` (service, mock, web test fixtures, the stale-path expectation).
- **Adding a required contract field breaks equality tests.** `history-analysis-service.test.ts` compares pre-refresh (not-fresh, `fresh:false`) vs post-refresh (fresh, `fresh:true`) summaries with `toEqual`; the freshness flag is genuine metadata and legitimately differs. Normalize it in the test (`withoutFresh`) rather than weakening the assertion — the numeric-equality intent is preserved.
- **Verify-answer schema is the host's to reconcile.** The verify subagent is prone to writing a rich-but-non-canonical answer: 0737's first attempt was canonical (good), but 0735/0736 wrote answers that failed `verify-answer-lint` (duplicate `Verdict:` line; `**Verdict:** PASS` bold form; missing per-requirement R1-R6 rows). The host must reformat into the canonical `Verdict: PASS` line + `| Req | Status | Evidence |` + `| AC | Status | Evidence Type | Evidence |` tables before `spur task verdict --from-answer`, or the deterministic verdict derivation is poisoned.

### Batch-driver mechanics (this run)

- **Bump-then-regen the lockfile.** `bun install --frozen-lockfile` fails after a pin change ("lockfile had changes, but lockfile is frozen"); run `bun install --ignore-scripts` (no frozen) to save the regenerated lockfile.
- **`bun run spur-check` is ~2 min; probe with `bun run lint` first.** The probe (biome + typecheck) catches format/type drift in seconds; only run the full gate once the probe is green.

### Getting from the run

- **The `skill` dimension and `SkillCall` extraction are strictly additive** — claude native `Skill` tool_use is preserved as a `history_tool_call` row AND emitted as `history_skill_call` (287 rows in the real corpus), so no regression in message/tool-call counts. The ledger invariant holds: `history_message + history_tool_call + history_skill_call == history_import_ledger`.
All other modified files (`docs/00_ADR.md`, `docs/features/D9_*`, `docs/tasks4/*`) are pre-existing in-progress changes from the sibling D9 batch — not mine. My session's changes are exactly the two docs under repair plus the `.spur/run/wrapup-learnings.md` artifact. No task/feature corpus was written.

Done.

## Drift repair (sp:doc-evolve, wrapup tasks=[0763])

0763 shipped code (bounded rollup derivations, migration 0039, `ROLLUP_DEFINITION_VERSION` v3) with zero key-doc updates. Repaired per constitution §7 / §4.5 / §6.5:

- **`docs/design/history-incremental-materialization.md`** — the E91/ADR-103 satellite (detail owner): header status `proposed (design)` → `implemented (0741, 0763)`; §5 class table split the "Global ranked" class per 0763's premise verification (loop findings → keyed aggregate over sessions via `deltaSessionScope`; ranked steps → index-ordered top-N via `rankOrderExpr`/`selectorIsUnfiltered`) with a dated correction note; §9 D7 `applyToolAliases` documented as scoped `{sources, since}` on incremental / guarded whole-table on full rebuild; §16 accepted limits replaced the stale "rebuild fully" row with the real residual limits.
- **`docs/04_DESIGN.md`** — index row for the satellite updated to `implemented (0741, 0763)` + description notes the bounded derivations; frontmatter version 1.63.0 → 1.64.0, `updated_at` → 2026-09-05 (§4.3 rule 3).
- **`docs/00_ADR.md`** — no change: ADR-103 records no class taxonomy as a decision (task plan step 8 gates a 00 note on that), and its read-path aggregation prohibition + definition-version decision still hold. (The visible ADR-103-adjacent diff is a pre-existing sibling-D9 change, not mine.)
- **`docs/03_ARCHITECTURE.md`** — no change: §7 carries no stale rollup-derivation-class claim.
- No task/feature corpus written.

## Learnings — task 0763 (2026-09-04 → 2026-09-05)

- [2026-09-04] 0763 (E91): Premise verification before freezing design — 0741's "global ranked, cheap because bounded" class split on inspection: loop findings is a keyed aggregate over sessions (reuses `deltaSessionScope`), ranked steps is an index-ordered top-N whose three rank indexes a SQLite unary `+` was defeating. Two problems, two fixes, no candidate-contribution table.
- [2026-09-04] 0763 (E91): Reject the speculative intermediate — per-bucket top-N + merge computed to 79k×1000 rows at 5-min grain (bigger than the corpus); dropping the `+` on unfiltered selectors is the whole ranked-steps fix, `EXPLAIN QUERY PLAN` as the deterministic proof.
- [2026-09-04] 0763 (E91): P1 — `distinctSourceFileCounts` recursive CTE: independent column-wise MIN anchor pair may not exist (walk starts nowhere, `[]`, `?? 0` under-count) and non-lex-next recursion is superpolynomial (600-file >89 s, 2000-file >118 s). Green EXPLAIN test passed only on an accidentally valid MIN-pair fixture. Fix: lex-next pair per walk row + guarded anchor (600-file 0.4 ms).
- [2026-09-04] 0763 (E91): P2 — required R6 measurement skipped (`## Testing` left as template); post-fix CTE 0.4/3.0/10.7 ms at 12k/198k/1M rows, sublinear in corpus. Gotcha: a "plan names the index" test proves neither correctness nor sublinearity — small fixtures dodge both.
- [2026-09-04] 0763 (E91): Scope creep (`config/**` in `coveragePathIgnorePatterns`) and test fidelity (hand-written SQL instead of real `topStepsBy*`) caught in review (P3).
- [2026-09-04] 0763 (E91): Derivation change ⇒ `ROLLUP_DEFINITION_VERSION` v2→v3 + digest re-pin (R8); existing DBs rebuild rather than extend.
- [2026-09-04] 0763 (E91): Doc-sync deferred to wrapup again — plan scheduled the 04/00 step but the commit shipped no doc edits; wrapup corrected the satellite's class table, accepted limits, alias note, and 04 index row + frontmatter.

# Wrapup learnings — task 0763 (feature E91)

## 2026-09-04 · 0763 — Bound the whole-corpus rollup derivations

### Conventions / patterns that worked

- **Premise verification before freezing design.** 0741's design classified `loop_findings` +
  `ranked_steps` as one "global ranked" class, rebuilt in full because "a top-N is not
  decomposable by bucket". The refine checked five premises against the real tree and three
  changed the build: `loop_findings` is a **keyed aggregate over sessions** (its grouping key
  carries `session_id`), not a ranking — so it reused the existing `deltaSessionScope` instead of
  new machinery; `ranked_steps` is a genuine top-N whose exact bounded path was the three rank
  indexes a unary `+` was defeating. Two different problems, two different fixes — reusing the
  existing helper and fallback over inventing a candidate-contribution table.
- **Reject the speculative intermediate.** The per-bucket top-N + merge design was computed out:
  exactness needs `RANK_DEPTH`=1000 per partition (79k buckets × 1000 rows at 5-min grain) —
  larger than the corpus it was meant to bound. The whole fix for ranked steps is dropping the
  unary `+` on unfiltered selectors via `rankOrderExpr`/`selectorIsUnfiltered`; filtered selectors
  keep the `+` and the selective `(source, ts)` index (R7 pins the no-regression).
- **One scope resolution feeds both consumers.** `deltaSessionScope` is resolved once and shared
  by loop findings and keyed aggregates, so the two can never disagree.
- **`EXPLAIN QUERY PLAN` as the deterministic proof.** R2/R7/R4 assert the plan names the rank /
  covering index and contains no `USE TEMP B-TREE FOR ORDER BY` unfiltered, and keeps the
  pre-change plan filtered.
- **Derivation change ⇒ version bump + digest re-pin.** Every step changed emitted SQL, so
  `ROLLUP_DEFINITION_VERSION` went v2 → v3 and the digest was re-pinned (keeping v2); existing
  databases rebuild rather than extend. The pinned-digest test trips on any derivation change
  (R8).

### Errors fixed (from Phase-7 review FAIL → verify PASS)

- **P1 — `distinctSourceFileCounts` recursive CTE broken two ways.**
  (a) The anchor `WHERE (m.source, m.source_file) = (SELECT MIN(source), MIN(source_file))` takes
  independent column-wise MINs whose pair may not exist in the table (e.g. sources `a`,`b` with
  files `m.jsonl`,`a.jsonl` → MIN pair `('a','a.jsonl')` absent) — the walk starts nowhere, returns
  `[]`, and the caller merges the miss as `?? 0`, silently wrong file counts.
  (b) The recursive step emitted *every* strictly-greater row per walk row with no lex-next
  selection and no dedupe — superpolynomial: 600-file corpus did not complete in ~89 s, 2000-file
  hung >118 s, contradicting the docstring's O(distinct files × log n).
  The shipped green EXPLAIN test passed only because its fixture accidentally contained a valid MIN
  pair. Fix: rewrite the recursive step to select the lex-next `(source, source_file)` pair per
  walk row and guard/de-anchor the start. Post-fix probes: 600-file 0.4 ms, 2000-file 1.2 ms.
- **P1 — no timeout/fallback on the hot refresh path.** `recomputeKeyedAggregates` called the
  broken CTE on every incremental refresh; with a real corpus it hangs the refresh indefinitely.
- **P2 — required R6 measurement never performed.** Task `## Testing` was the untouched template;
  the 3-scale × 400-row delta timing was a plan step that got skipped, and the pre-fix
  implementation could not be sublinear anyway. Post-fix rollup-level measurement recorded: CTE
  0.4/3.0/10.7 ms and refresh 126.5 ms / 2.13 s / 10.83 s at 12k/198k/1M rows; 400-row delta on 12k
  base → 151.1 ms incremental, files 30→130 correct. Caveat: single-run dev-laptop timings,
  reported as measured.

### Gotchas

- **A test asserting "the plan names the index" is not proof of correctness or sublinearity.**
  Small fixtures dodge both defects while CI stays green — the residual risk note names exactly
  this: "the green test suite masks the P1 defects; fixtures are small and accidentally
  anchor-valid, so CI stays green while production refreshes hang or under-count."
- **Scope creep in the diff.** `config/**` added to `bunfig.toml` `coveragePathIgnorePatterns` —
  unrelated to any requirement, unmentioned in the Solution (P3).
- **Test fidelity.** The filtered-plan test hand-wrote the SQL instead of calling the real
  `topStepsBy*` under a filtered selector, so the `rankOrderExpr` routing was verified only
  indirectly at its 5 call sites (P3).
- **Doc-sync deferred to wrapup again.** The plan scheduled a doc step ("update 04 history
  surfaces if the rollup derivation contract is described there; note in 00 only if the class
  taxonomy is recorded as a decision") but the implementing commit shipped no 04/00 edits — the
  same-commit obligation (§5/T3) fell to wrapup, which corrected the E91 satellite's class table,
  accepted limits, and alias-backfill note, and the 04 index row + frontmatter. The satellite's
  class-taxonomy text (the "global ranked / honest limit" framing) was the stale claim; ADR-103
  itself records no class taxonomy as a decision, so no 00 change was warranted.

## Working learnings

## 2026-09-06 — batch f21-7d20 (runall F21, ADR-109)

### 0787 — make task creation and checking agree on valid persisted content

- Conventions — the section matrix (`config/tasks/section-matrix.yaml`) is the sole semantic authority: `sectionsForStatus` throws loudly on missing entries, no silent fallback. Removed `DEFAULT_CREATION_SECTIONS` and `FALLBACK_MATRIX`; packaged/compiled builds load a matrix data asset copied from the canonical YAML and fail loudly with attempted paths if unreachable — same task must never render differently by installation layout.
- Conventions — one frontmatter writer: `serializeTaskFrontmatter` in `packages/domain` (shared YAML emitter with `MarkdownDocument.parse`); reader/writer cannot drift. Never hand-interpolate YAML, never use `escapeYamlValue` as a writer. Round-trips quotes, backslashes, colons, Unicode, newlines exactly.
- Pattern — `checkContentPolicy` is the single creation/checking policy seam; 0788's readiness post-check consumes it. Creation renders the candidate AS `todo` and validates against the matrix `todo` row: complete spec enters `todo`, capture without required todo bodies lands `backlog`.
- Error fixed — batch items silently dropped template-seeded Background: `batchCreate` passed `background: item.background ?? ''` (never `undefined`) while the template-append path fires only on `undefined`, so `template: review` batch items lost the template Background that single create kept. One-token fix: pass the value through so `undefined` survives. Lesson: `?? ''` destroys tri-state semantics at API boundaries.
- Decision recorded — placeholder-only Requirements at `todo` no longer hard-fails: matrix-aware gating intentionally supersedes task 0339's unconditional gate (matrix marks Requirements todo-optional; creation ships guidance-comment scaffolds in optional sections and checking must agree — create→check parity was the task's point).
- Pattern — validate candidates BEFORE WBS allocation/lock; batch invalid ⇒ `TaskCandidateInvalidError`, zero files, no parent mutation.
- Convention — one parseable raw/enveloped JSON error on stdout; exit 1 candidate-invalid/preparation-failed, 2 usage, 3 collision/dedupe; enveloped errors collapse to `INTERNAL_ERROR` + `details.cliCode`.
- Gotcha — auto-status candidates run the L1–L3 policy twice (todo-eligibility probe + final validate); negligible next to fs I/O, noted not fixed. `summarizeWithStatus` at 7 positional params — switch to options object only if it grows.
- Process — checker-policy change ⇒ explicit unsuppressed corpus audit (T10): 289 PASS / 10 FAIL, all pre-existing done-status L4 findings, 0 from the change.

### 0788 — deliver ready-by-default task creation across CLI and planning

- Pattern — ALL agent orchestration lives in `packages/app/src/services/task-readiness.ts`; `task-service.ts` writers have zero diff (verified via `git diff 272451a8d131`). Deterministic writers never dispatch agents; CLI injects `context.agentService()` ports from outside locks.
- Pattern — default create: save capture → prepare the SAME WBS via the canonical ready competency → deterministic `task check` must pass as `todo` → promote backlog→todo only on pass. "Exit 0 alone is not readiness." `--skip-ready` = zero-model title-only backlog capture; `--agent` + `--skip-ready` is invalid usage (exit 2).
- Pattern — failure contract: `TaskPreparationError` carries stage/wbs/filePath/findings/recoveryCommand (`/sp:dev-refine <wbs> --auto --depth ready`); never roll back, delete, or silently recreate; retry keeps the same WBS identity.
- Pattern — batch: `prepareBatchTaskReady` runs strictly BEFORE `svc.batchCreate`, schema-validates the whole batch once, zero files on rejection; host planning synthesizes inline then calls `batch-create --skip-ready` so a host batch can never trigger a second model pass.
- Error fixed (P2) — Bun one-liner digest read the wrong argv: `bun -e '<code>' <file>` places the operand at `process.argv[1]`, not `[2]`; `Bun.file(undefined)` throws ("Expected file path string or file descriptor", verified on bun 1.3.14). Fail-closed (everything degraded to refineall) but the run-scoped ready-evidence stage was dead as written. One-line fix: `process.argv[1]`.
- Gotcha — batch raw-mode preparation failure passed `err.message` only while single create folded "Recover with: …" into stderr; recovery action must be mirrored in the batch branch for non-JSON output.
- Gotcha — seeded jq fallback verifies strictly less than the monorepo TS finalize (row status only, no per-row checklist evidence or digest freshness) — fail-open relative to `finalizeIdeaHandoff`; bounded by ready-prepare shape validation. Fail-closed beats fail-open, but fail-closed that always trips (the P2) silently disables a stage.
- Gotcha — `DEFAULT_READY_PREPARE_TIMEOUT_MS` docstring said "10 minutes", value is 900_000 = 15; and no CLI surface overrides the preparation budget yet.
- Convention — handoff gates on evidence, not structure: stale `planningDigest` degrades to refine even when checks pass; refineall-vs-runall recommendation is mutually exclusive; missing/stale readiness evidence yields one precise preparation action while unfinished dependencies stay visible.
- Testing pattern — fake-executor matrix: default/skip/missing-agent/timeout/invalid-output/retry-identity/batch-rejection/host-no-double-synthesis; `exit 0 alone is not readiness` and `preserves authored work (no rollback)` as named regressions.

### Doc-sync (this wrapup)

- Gotcha — flipping an ADR status (Accepted→Implemented) in-commit does not propagate: 03 §12.4 ("Approved extension, not yet shipped … will reuse") and the 04 satellite index row stayed stale even though `updated_at` was already today. Sweep derived docs for "not yet shipped"/"will" phrasing whenever an ADR status flips; frontmatter recency alone proves nothing about body sync.

[You have received this identical output 9 times. Re-reading 'agent://DocSync788' will not change it — use a narrower selector (path:A-B), or proceed with the edit.]

Wrapup complete. Summary:

**Doc drift repair (sp:doc-evolve wrapup, batch 0796–0799):**

- `docs/03_ARCHITECTURE.md` — §25 heading dropped "(accepted design — not yet built)" (§6.4 rule 1); body rewritten to the shipped mechanism: `disabled` config authority, upstream quota events, `setProjectExecutorDisabled`, `agent_executor_updates` durable record + DAO, one server consumer with correct lifecycle, CLI flush-before-exit, in-run exclusion, launch-boundary reload, reserved recovery contract. Version 1.42.0 → 1.43.0.
- `docs/04_DESIGN.md` — index row status → "implemented (0796–0799); ADR-111"; added `agent_executor_updates` row (migration 0040) to the tables table; added an accurate §7.9 note that the quota events are **bus-consumed, not `SYSTEM_EVENT_CATALOG`-registered** (verified against `event-names.ts`), pointing to the satellite §4. Version 1.70.0 → 1.71.0.
- `docs/design/executor-availability.md` — frontmatter `status: implemented`, version 1.1.0; header updated (all four tasks done, ADR-111 Accepted); added a shipped-delta note on catalog registration. Detail-first order followed (satellite before its index row).
- `docs/00_ADR.md` — already correct (ADR-111 Accepted, frontmatter current); no edit needed.

Per the §7 repair protocol, I verified frontmatter vs §4.1 (`owns`/`authority`/`updated_at` all match; bumps done same-edit), confirmed ADR-111's `03 §25` pointer still resolves, and confirmed no task/feature corpus was written. Two pre-existing orphan satellites (`observability-module-refactor.md`, `sqlite-forensics-token-time-per-step.md`) were found but are out of this batch's scope (J93/E5-era, referenced from task corpus) — flagged, not touched. The project's real gate is Biome (code only; `.md` files are ignored), so the doc edits carry no gate risk; the edit tool's markdown checks passed on all three files.

**Learnings artifact** written to `/Users/robin/xprojects/spur-new-runall-b5-a57e58e6/.spur/run/110d68dc-41b0-4764-ab00-ee8c06dd2b29-wrapup-learnings.md` (grouped by date 2026-09-07 and WBS 0796–0799, plus batch-level lessons). It follows:

# Wrapup learnings — run 110d68dc (batch 0796–0799, feature B5)

## 2026-09-07

### 0796 — config: executor `disabled` flag respected in routing and doctor

- **Convention (strict-boolean config):** `agent.executors[].disabled` is boolean-only. The Zod
  schema and the shipped JSON Schema (`apps/cli/schemas/spur-config.schema.json`) must reject
  `"yes"`/`"true"`/null/`1`/`{}` *identically* — one schema passing what the other rejects is a
  silent config-format divergence that bites later. Update both plus `config/config.example.yaml`
  in the same change.
- **Merge semantics:** raw global/project merge yields false by default; a project *omission*
  inherits global true, an explicit project false overrides it. Layer tests must pin both
  directions, not just "defaults to false".
- **Explicit-pin discipline:** a disabled executor that is *explicitly pinned* (agent run, drain,
  team materialization, role ladder) fails loudly pre-spawn with the profile name and the enable
  fix (exit 2), and is **never silently substituted**. Automatic selection skips disabled
  candidates; explicit references never fall back. Materialized team agent/model pairs cannot
  bypass a later disable — the final enabled check runs immediately before each subprocess launch.
- **Doctor probe hygiene:** disabled entries are synthesized from config without a probe
  (`usable: false`, error `disabled by config`) — never probe what config says is off. The
  fingerprint must include the disabled state or a stale cache serves pre-disable eligibility.
  Elected enabled row stays `agents[0]`.
- **Exit-status contract:** doctor *inventory* exits 0 with intentional disables; *naming* a
  disabled executor (or all-disabled sets) exits nonzero. Tests pin inventory-vs-named exit codes
  separately.

### 0797 — config: safe single-entry `setProjectExecutorDisabled`

- **Pattern (document-model edit):** flip one YAML key via the parsed document model, not text
  search — comments, ordering, unrelated values, and file mode (`0o640`) survive. Byte-stable
  no-op when the explicit value already matches; explicit false is *written* when the attribute is
  absent.
- **Strict no-op discipline:** missing file / missing `executors` / missing executor return a
  structured `{status:'unchanged', reason}` and create **nothing** — no path or dir creation on
  no-op paths. Invalid args (empty name, non-boolean) reject before any filesystem work.
- **Error taxonomy:** stable codes `INVALID_CONFIG` (bad args, malformed/ambiguous YAML,
  aliases/merge keys, duplicate names, symlinked config via `lstat`), `CONFIG_CONFLICT` (external
  change detected pre-commit), `CONFIG_WRITE_FAILED` (lock/atomic-write failure).
- **Concurrency:** per-path exclusive lock keyed `<configPath>.lock` with **dead-owner reclaim
  only** (a live writer's long hold is never stolen); external-change detection by
  mtime/size/ino identity immediately before rename; atomic same-dir tmp + fsync + rename with
  mode preservation; loader cache invalidated on success. Locks are conflict *detection* — an
  arbitrary editor never honors the lock, so never retry silently over a detected conflict.

### 0798 — upstream: quota observation producer in @gobing-ai/ts-ai-runner

- **Upstream-delivery convention:** the producer lives in the upstream package; Spur records the
  handoff task (commit, harness task 0065 done) and does **not** bump/publish — release is
  operator-gated. Tested package identity by commit (0.4.56+9285ab4), not version.
- **Classifier discipline (allowlist, structured-only):** only confirmed-exhaustion codes
  (`insufficient_quota`, `insufficient_credit_balance`, `quota_exceeded`, `usage_limit_reached`,
  `credits_exhausted`, `billing_hard_limit_reached`, `provider_quota_exhausted`) over structured
  JSON error envelopes produce events. Generic 429/`rate_limit_error`, `overloaded_error`,
  `authentication_error`, context-length, timeout, free text, *quoted prompt content*, and
  non-JSON stderr are tested **negatives** — zero events, original result intact. Successful
  stdout is never scanned for quota vocabulary.
- **Deterministic identity:** `observationId` = sha256 over evidence/reason/attribution — stable
  across redelivery, so one event per observation (producer emits at most once per id).
- **Attribution:** exact `{projectId, executor, agent, model}` carried via `quotaContext` from the
  dispatch; missing attribution stays observable but cannot mutate config. Never infer an executor
  from agent/model similarity.
- **Bounded evidence:** trailing 8 KiB (`MAX_QUOTA_EVIDENCE_BYTES`); the same classifier drives
  buffered, streaming/team, and opt-in health-probe paths (health stays read-only by default).

### 0799 — app: durable quota updates, server consumer, runtime refresh

- **Pattern (durable latest-observation):** one pending row per `(project_id, executor_name)` in
  the existing SQLite DB (`agent_executor_updates`, migration 0040, `AgentExecutorUpdateDao`) —
  chosen over a ledger cursor or the generic job queue because it coalesces superseded writes,
  survives restart, and isolates delivery from event-history pruning. Observation order is
  `(observedAt, observationId)` with deterministic lexical ID tie-breaking; a conditional
  latest-observation upsert with version-specific ack means stale/duplicate/superseded
  classifications never overwrite newer state.
- **Lifecycle (server):** exactly **one** project-scoped consumer starts **before** autostart or
  accepting dispatch; shutdown detaches subscriptions, flushes, and final-drains **before** DB
  close and supervisor teardown. Startup failure is logged non-fatal — rows stay pending for the
  next start.
- **Lifecycle (CLI):** the same subscription attaches to agent/workflow/team run buses with
  flush-before-exit; persistence failure is reported while preserving the original agent failure.
- **Crash-safety:** a crash after YAML rename but before ack replays the idempotent operation on
  restart; failed writes stay pending and visible (no failed ack, 3-attempt bound, serial drain —
  bus wake-ups and a 30 s poll feed the *same* serialized drain, so bus callbacks never
  independently write YAML).
- **In-run exclusion vs persistence:** a run-scoped `agent.quota.exhausted` listener is
  correlation-filtered to the active invocation and escalates as `resource-exhaustion` — the
  current fallback set excludes the executor **without waiting for persistence**.
  `reloadAgentConfig` suppliers thread into team/workflow services so availability re-resolves at
  each selection/launch boundary without restart.
- **Recovery is a reserved contract:** `agent.quota.recovered` maps trusted recovery through the
  same `setProjectExecutorDisabled` path to `disabled: false`; absent entries stay absent. No
  timer, poller, or automatic recovery producer exists — the 30 s poll is pending-record delivery
  only.
- **Trusted-shape schemas on a Workers-safe subpath:** the Zod schemas ship as
  `@gobing-ai/spur-config/agent-quota-events` (a subpath export like `./loader`) so
  Workers-bundled consumers never pull the Node-only root barrel; the consumer validates every
  event against them before any attribution check — a malformed payload is a classified rejection,
  never a YAML write.

## Cross-cutting (batch-level)

- **Docs sync was done in-commit per task** (T3/T9): 0796/0797 touched `04_DESIGN.md` +
  `docs/design/executor-availability.md`; 0799 flipped ADR-111 to Accepted. The wrapup hop still
  had to fix: 03 §25 still read "(accepted design — not yet built)" after the mechanism shipped
  (§6.4 rule 1), the satellite header still said "0798–0799 remain", the 04 index row status was
  stale, and the new `agent_executor_updates` table had no 04 table row. Frontmatter
  version/`updated_at` bumps belong in the same edit as the body change.
- **The two quota events are bus-consumed, not `SYSTEM_EVENT_CATALOG`-registered** — verify
  against `packages/app/src/services/event-names.ts` before writing any "catalog entries provide
  presentation" claim; board presentation awaits ADR-110 (catalog-open ingestion, still Proposed).
  A 04 edit that names an enforcement surface must be checked against the actual file.
- **Upstream tasks don't create repo surface:** 0798 (upstream producer) required no 00/03/04
  repo-side surface — only the consuming side (0799) did.
Wrapup complete for task batch [0815].

**Doc-evolve wrapup — drift repair:**
- **Drift audit (targeted to 0815's change surface):** zero delta in `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/*`. The merge `39563d002` changed only `package.json`/`bun.lock` (ts-db ^0.4.62 catalog bump), two workaround deletions in `packages/app`, and four test assertion repairs — no CLI/flag/config/env/schema/DTO surface (no T3), no decision reversal (no T1/T2; 0784 R1 intent restored, not changed), no mechanism replacement (no 03 delta), no satellite added/changed (no T9). No doc claimed `queryFirst` returns null or documented the deleted workarounds; the version table in `history-incremental-materialization.md` is a frozen incident record, not a current claim.
- **Contract-verify:** 00/03/04 frontmatter matches §4.1; `updated_at` plausible for 0815. *(Flagged, not edited: commit `5abb2d68b` — task 0817's own doc edits — made substantive 04 changes without bumping 04's `updated_at`; that's 0817's obligation, kept out of this diff.)*
- **Lesson-append (§8):** three lessons appended to `docs/99_PROJECT_CONSTITUTION.md` (00: facade-fix scoping; 04: weakened-assertion, registry-package release coordination), frontmatter bumped 1.5.1→1.5.2 / `updated_at` 2026-09-09 in the same edit. No task/feature corpus written; pre-existing dirty files (`protected-files.yaml`, `docs/tasks4/0815_*.md`) untouched.
- **Learnings artifact:** written to `/Users/robin/xprojects/spur-new/.spur/run/713a9136-cac5-44c4-a5dc-de498f61603d-wrapup-learnings.md`.

---

# Wrapup learnings — 2026-09-09

Tasks: 0815

## 2026-09-09 · 0815 — Align RunDao.traceRowById return type with queryFirst SQL-NULL semantics

### Conventions

- **Fix the facade, not the consumers.** When a declared type contradicts runtime behavior across a
  package boundary, the adapter/facade lies — fix it once at that layer. The retype-15-DAO-
  signatures and per-call-site normalization alternatives were rejected because they leave every
  sibling call site broken. Hand-written call-site compensation (`?? undefined` workarounds with
  explanatory comments) is the exact pattern AGENTS.md forbids — it accumulates because the facade's
  runtime contradicts its declared contract.
- **Assert the exact contract value a test's comment claims.** A regression test asserting
  `toBeFalsy()` while commenting "queryFirst returns undefined" cannot fail when the contract
  breaks. The weakened assertion sat directly on top of the defect and hid it for a release cycle;
  the fix strengthened it to `toBeUndefined()`.
- **A cross-repo dependency fix is a publish-then-bump flow, not a local edit.** `@gobing-ai/ts-db`
  is consumed as a published registry package (resolved via bun's global cache), not a workspace
  link — a local ts-libs edit never reaches Spur. Plan steps must name both sides: release/publish in
  ts-libs, then catalog bump + install in Spur.
- **Restore intent, don't widen scope.** The "no authoritative row" refusal string and trigger
  condition (0809 R3) had to stay byte-identical; the workaround deletions were behavior-preserving
  because the adapter now supplies what call sites compensated for. Sweeping every `=== undefined`
  comparison into `== null` style was explicitly out of scope — the adapter fix makes them correct
  as written.

### Errors fixed

- `BunSqliteAdapter.queryFirst` cast `bun:sqlite` `Statement.get()` to `T | undefined` without
  normalizing — `get()` returns `null` on no match, so every no-row lookup resolved to `null`
  against a type that said `undefined`. The D1 adapter already normalized (`?? undefined`); the two
  adapters disagreed on the same `DbAdapter` interface. Fixed in ts-libs (inner cast corrected to
  `T | null` + `?? undefined`), released as `@gobing-ai/ts-db@0.4.62`.
- The `existing === undefined` identity-stamp guard at `workflow-service.ts:213` was semantically
  wrong under `null` (a genuinely new row could skip stamping) — latent, not shipped-broken, because
  the inline setup writes identity in the insert. After the adapter fix it is correct with no edit.
- Two stale compensating `?? undefined` workarounds deleted from `run-artifact.ts` and
  `inline-run-setup.ts`; surrounding refusal/attach branches unchanged.
- Weakened not-found assertions repaired (`run-dao.test.ts` → `toBeUndefined()`), plus the
  assertion suite in `db.test.ts`, `migrations.test.ts`, `inline-run-setup.test.ts` that had
  codified the old null contract.

### Patterns

- **Retargeting a deferral to root cause.** The original 0815 framing blamed the declared return
  type; triage proved the type correct at every layer and located the lie in the adapter
  implementation. Scope was rewritten around the actual root cause, with the DAO signature left
  alone. Evidence was graded HIGH (executed/reproduced) vs MEDIUM (read+reasoned) vs LOW
  (unverified) so the implementer knew which claims still needed proving — e.g. "no shipped path is
  broken" was an absence claim from partial call-graph tracing, explicitly re-rateable to P1.
- **Blast-radius analysis before the fix.** Every `?.` / `??` / truthiness call site is unaffected
  by null→undefined; only strict `=== undefined` comparisons change, and each one changed from
  wrong to right. Known exposed sites were enumerated with their failure modes (identity stamp,
  escalation-packet sink throw-then-swallow, unreachable aggregate).
- **Behavior-preserving deletion verified by contract tests.** After removing workarounds, the
  refusal-contract and malformed-metadata tests were re-run to prove the exact message strings and
  branch triggers survived byte-identical.

### Gotchas

- **TS server stale module cache after dependency bumps.** After `bun install` version changes the
  LSP keeps serving pre-bump types (6 false positives this session on `bounded-child-run*`).
  Restart the TS server (or session) after dependency sync before trusting diagnostics.
- **Importer-schema drift after dependency bumps.** `importer-schema-check` fails on
  recorded-vs-installed version drift in gitignored `.spur/spur.db`; remedy is a manual
  `spur migrate` per checkout — environment, not a regression.
- **`spur task update` exposes no rename flag.** A task title can't be renamed, so a retargeted
  task's frontmatter name keeps the stale symptom phrasing; Background/Requirements are
  authoritative over the title until a rename surface exists.
- **A bare-aggregate query always returns one row** — a `=== undefined` guard on it is unreachable;
  leave it, document it, and don't sweep it into a "fix the whole class" change.
- **Task references sections outlive the task.** 0815's References remained the durable parking
  spot for unrelated session-review residuals (items 1–6) that predate and outlive the fix; if the
  task closes, those items need a new owner surface first.
**Drift repaired and committed** — `e23efdaaa`, 5 paths, tree clean. Artifact written to `/Users/robin/xprojects/spur-new/.spur/run/446990df-5098-4fd3-b269-d75d5a83acd1-wrapup-learnings.md`.

Drift report (§7 + §4.3, over 0850's owners):

| # | Doc | Reality | Doc said | Repair |
|---|---|---|---|---|
| 1–3 | `00_ADR`, `03_ARCHITECTURE`, `04_DESIGN` | content edited 2026-09-14 | `updated_at` 2026-09-09/09-13, version unbumped | minor bump + date |
| 4 | `design/cli-contracts.md` | `spur agent list --specs` takes `--server <url>` and merges live supervisor status (`agent.ts:55,326-348`) | detection only | flag + behavior documented |
| 5 | `design/project-switcher.md` | `spur projects list --fleet` exists (`projects.ts:113`) | `list [--json]` only; stale `updated_at` | row widened, date refreshed |
| 5b | `04_DESIGN` index | satellite bannered superseded | row read as current | ADR-116 disclosure |

Zero-finding checks backed by commands: CLI noun/verb + `--json` parity (`consistency.test.ts` 3 pass), module inventory vs `apps/web/src/modules/*/index.ts*`, `mergeTimeline` 0 hits, `RETIRED_ROUTES` match, `FleetDeclarationSchema`/`FleetService` match, `/api/team/*` still live, `AGENTS.md` map == §4.1, 65/65 `docs/design` files indexed, all new links/anchors resolve.

Verification: `test-pre-check` green (45 rules); 48 doc-related tests pass. Full `spur-check`: 8480 pass / 1 fail — `agent.test.ts:1075` fails only because this session exports `SPUR_ROLE=coder`, which the inline path inherits via `ctx.env.SPUR_ROLE`; unsetting that one var gives 48/48 pass, and the failure reproduces with my doc changes reverted. Not a regression.

---

# Wrapup learnings — batch 0850 (feature G64)

Batch 0850 — *Reconcile superseded authority across ADRs, architecture, and templates* — is `done` at `7db3fb9ba` (21 paths). This wrapup ran `sp-doc-evolve` (§7 drift-audit + §4.3 contract-verify) over the owners the task touched and repaired the surviving drift in `e23efdaaa` (5 paths).

## 2026-09-14 · WBS 0850 · recording a supersession without rewriting history

### Conventions

- **Additive supersession, never a rewrite.** ADR-052 keeps its number, title, date, `Decision`, `Why` and `Detail` links byte-identical; only the status line becomes `Superseded by ADR-116` (`docs/00_ADR.md:500`). The replacement carries its own `Supersedes:` and `Retains:` lines. A reversal costs one status-line edit plus one appendix — history stays readable where it changed.
- **Re-check the ADR ceiling in the same pass that writes the entry.** ADR-115 was reconfirmed as the last entry (`docs/00_ADR.md:1639`) immediately before ADR-116 was appended. Parallel planning can consume a number between "I picked 116" and "I wrote 116".
- **One carrier per fact.** The pointer lives on the status line only, and a test enforces that ADR-052 is the *only* pre-116 ADR carrying it (`adr-supersession.test.ts` (c1)) — so a later well-meaning "also update ADR-086" edit fails loudly instead of silently doubling the authority.
- **Superseded satellites are bannered, not rewritten.** `workspace-design.md`, `inbox-board-module.md`, `board-module-boundaries.md`, `spur-team-mode-design.md` keep their bodies as the historical record, gain a `> **Superseded (ADR-116).**` banner and a `**Status:**` line, and forward to the current owner. Deleting them is deferred to the cutover commit.
- **Render a task-owned invariant as a test at the moment it could be violated.** (c2) reads the *working* diff of `docs/00_ADR.md` and allows only ADR-116 lines plus ADR-052's old/new status line — the assertable form of "no historical decision is rewritten".

### Patterns

- **Derived-owner reconciliation is a chain, not a vibe.** One decision propagated through: ADR (`00`) → architecture §14 (`03`) → index rows + per-verb deprecation table (`04`) → owning satellites (`docs/design/*`) → both seeded config templates → `01` scope row → `help2` pages. The 21-path diff is exactly that chain; skipping any link leaves a doc reading as current.
- **Supersession is two-sided.** The new ADR must declare what it *Retains* (ADR-037/057/022). Without it, a retired decision's neighbours read as implicitly retired too.
- **Widen the existing owner before inventing a satellite.** The fleet data contract (`FleetDeclaration`/`FleetService`) landed in `docs/design/project-switcher.md` §3.1 with its `owns:` line widened — no new file.
- **Retire by redirect, not by deletion.** `RETIRED_ROUTES` in `apps/web/src/router.tsx:14-19` maps `workspace` / `inbox` / `teams` → `/board/projects*`, so stale URLs keep resolving while the modules are gone.
- **Deprecate a CLI noun in place, then gate its removal on evidence.** All six `spur team` verbs keep running with a one-time stderr warning and unchanged exit codes; `config/transition-shims.json` (`team-noun-retired`) names the removal condition (no caller in `config/workflows/`, `plugins/sp/`, `scripts/`, `docs/`). The noun is removed by a *later* commit once that condition holds.
- **Prove the surface claim from the shipped tree, not from the doc.** §14's module inventory was verified against `id`/`order` in each `apps/web/src/modules/*/index.tsx`: observability 10, history 20, features 30, `task-kanban` id `tasks` 40, projects 45.

### Errors fixed

| Symptom | Root cause | Fix |
| --- | --- | --- |
| `00_ADR`, `03_ARCHITECTURE`, `04_DESIGN` carry `updated_at` 2026-09-09 / 2026-09-13 despite 2026-09-14 content edits | §4.3 metadata not refreshed with the content | minor version bump + `updated_at: 2026-09-14` |
| `project-switcher.md` `updated_at` stayed 2026-09-13 although `owns:` was widened and §3.1 added | its three sibling satellites were refreshed in the same commit, it was missed | `updated_at: 2026-09-14` |
| `cli-contracts.md` `spur agent list` had no `--server <url>` and no live run-status merge | 0848 moved both from `spur team status`; `docs/help/cmd_agent.md:113` and the plugin reference were updated, the owning non-UI satellite was not | flag added to the heading + one sentence naming the merge, its states and the unreachable-server fallback |
| `project-switcher.md` §6 listed `list [--json]` only | `owns:` widened to "the project fleet" but the verb table was not revisited, while `04_DESIGN` already cited `spur projects list --fleet` | `list [--json] [--fleet]` + the resolution it performs |
| `04_DESIGN`'s index row for `spur-team-mode-design.md` read as current | three of four bannered satellites got an index disclosure; this one was missed | same "**superseded by ADR-116**" disclosure as its siblings |

### Gotchas

- **`spur task update --section "Q&A"` appends; it does not replace.** (`apps/cli/src/commands/task.ts:434-435`) An intended "anchor qualification" landed as a duplicate 44-line Q&A entry with the stale anchor surviving in the live copy. The replace path is a body starting with `<!-- qa:replace -->`. Use that marker whenever the intent is to *correct* an existing entry.
- **A doc-diff guard can veto an unrelated metadata edit.** `adr-supersession.test.ts` (c2) reads the uncommitted `git diff HEAD -- docs/00_ADR.md` and rejects any added line that is not ADR-116 or the status line — so a §4.3 frontmatter refresh fails it while the tree is dirty. Its own docblock states the assertion is vacuous once committed, i.e. the guard is scoped to the task's working window; a doc repair belongs in its own commit.
- **Ambient `SPUR_ROLE` breaks the test suite from inside a Spur-driven session.** `runAgentRun --agent inline` returns 1 instead of 0 (`apps/cli/tests/commands/agent.test.ts:1075`) because the auto path inherits the dispatcher role through `ctx.env.SPUR_ROLE` (`packages/app/src/services/agent-service.ts:2236`, 0551 R2) and the test's `agentConfig: {}` has no executor for `coder`. Bisected: unsetting **only** `SPUR_ROLE` turns 1 fail into 48 pass. Run the gate as `env -u SPUR_ROLE bun run spur-check`, or outside the session.
- **The owning non-UI satellite is the link that gets missed.** CLI behavior changes tend to land in `docs/help/*` (parity enforced by `help-doc-parity.test.ts`) and the plugin reference tree, while `docs/design/*-contracts.md` — the §6.5 owner of signatures and defaults — has no parity test at all. Grep the owning satellite explicitly after any verb/flag change.
- **Widening `owns:` does not update a document's tables.** Treat an `owns:` edit as a trigger to re-read the body for facts that just fell inside the widened responsibility.
- **Cross-artifact identity matters in ADR/Plan prose.** `config/config.global.yaml` is the machine-wide layer `spur init` seeds as `~/.config/spur/config.yaml` (`apps/cli/src/commands/init.ts:31-34`; `:162` skips it from the project-template copy); `config/config.example.yaml` is the project template. Naming the wrong one sends readers to a file the command never reads.
- **Do not "fix" a historical ADR that is still true.** ADR-086 presents `agent.team.<id>.members` and the `agent.team.demo` example as current. Verified *not* false: `team: z.record(z.string(), TeamConfigSchema).optional()` still parses (`packages/config/src/index.ts:658`) and `misplacedGlobalKeys` reports the key rather than rejecting it (`:979-990`). Owner is the cutover commit that removes the noun.
- **A §4.3 metadata refresh is a content edit, not bookkeeping to defer.** `version:` had already been left behind once before (ADR-113/114/115 landed 2026-09-11 with no bump), so stale `updated_at` accumulates silently across a program rather than failing anywhere.

### Unverified / open (carried, not fixed)

- 0850's own closure items: the duplicated Q&A entry (P3), the Design/Plan reference to `config/config.example.yaml` as the seeded artifact, one accepted `L4.stale-line-anchor` warning, and a cosmetic double blank line in G64's AC fence.
- Retired Board surfaces with no owning task claim — process watch list (0852) and the three Teams supervisor facets (0853).
- `bun run spur-check` cannot go green inside a git worktree on this machine (minified-identifier renames in `plugins/sp/lib/idea-handoff.generated.mjs`) — unassigned harness residual.

## Drift report — 2026-09-14 (doc-evolve over 0850's owners)

Checks run: 8 (§7 items) · Findings: 5 · Repaired in `e23efdaaa`

| # | Doc | Reality / source says | Doc said | Authority | Trigger | Repair |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `00_ADR.md` | content edited 2026-09-14 (ADR-116, ADR-052 status) | `version: 1.44.0`, `updated_at: 2026-09-09` | §4.3 | T1 | version 1.45.0, date refreshed |
| 2 | `03_ARCHITECTURE.md` | §14 rewritten 2026-09-14 | `version: 1.46.0`, `updated_at: 2026-09-13` | §4.3 | T1 | version 1.47.0, date refreshed |
| 3 | `04_DESIGN.md` | index rows + `spur team` deprecation table changed 2026-09-14 | `version: 1.73.0`, `updated_at: 2026-09-09` | §4.3 | T3/T9 | version 1.74.0, date refreshed |
| 4 | `design/cli-contracts.md` | `spur agent list [--specs]` accepts `--server <url>` and merges live supervisor status (`agent.ts:55,326-348`; `docs/help/cmd_agent.md:113`) | detection only | §6.5 | T3 | flag added; merge, states, fallback documented |
| 5 | `design/project-switcher.md` | `spur projects list` accepts `--fleet` (`projects.ts:113`); `04_DESIGN:152` already cites it | §6 listed `list [--json]`; `owns:`/§3.1 changed with stale `updated_at` | §6.5, §4.3 | T3 | row widened to `[--fleet]`; date refreshed |
| 5b | `04_DESIGN.md` | `spur-team-mode-design.md` carries a superseded banner | index row read as current | §4.5, §7 | T9 | ADR-116 disclosure added |

Zero-finding checks (with the command that produced zero):

| §7 item | Evidence |
| --- | --- |
| Real CLI surface vs docs | `bun test apps/cli/tests/consistency.test.ts` — 3 pass: noun parity both directions, `--json` parity per verb |
| `03` module inventory vs tree | `rg -n "id:\|order:" apps/web/src/modules/*/index.ts*` → 10/20/30/40/45 exactly as §14 states |
| Retired module/merge claims | no `workspace`/`inbox`/`teams` dir under `apps/web/src/modules/`; `mergeTimeline` → 0 hits |
| Redirect table | `apps/web/src/router.tsx:14-19` matches §14's `RETIRED_ROUTES` description |
| Fleet contract vs code | `FleetDeclarationSchema` (`packages/config/src/index.ts:537`) and `FleetService`'s five methods match `project-switcher.md` §3.1 |
| `/api/team/*` still live | 7 routes still registered under `apps/server/src/modules/team/`; §14.1's transport table accurate |
| Doc-map agreement | `AGENTS.md:88-98` vs constitution §4.1 — same meaning, no edit owed (§4.4) |
| Index discoverability | every file in `docs/design/` is referenced from `04_DESIGN.md` (65/65) |
| Reference resolution | every link added by `7db3fb9ba` resolves; `<a id="spur-agent-list---json---specs">` preserved across the heading change |
| Template identity | `init.ts:31,162` confirms `config.global.yaml` → `~/.config/spur/config.yaml` and `config.example.yaml` → project template |

Verification of the repair: `bun run test-pre-check` green (45 rules); `consistency`, `help-doc-parity`, `agents-md-portable-alignment`, `init-templates`, `json-envelope-inventory` green (48 pass); `adr-supersession` green once the frontmatter refresh was committed (c2 vacuous by design). Full `bun run spur-check`: 8480 pass / 1 fail — the ambient `SPUR_ROLE` pollution above, reproduced identically with the doc changes reverted, so not a regression from this wrapup.
**Wrapup complete — zero drift, zero repairs needed, no corpus writes.**

- **Doc-evolve audit (§7):** batch resolved to task `0850` from the validated capture. All reconciliation 0850 required already landed in `7db3fb9ba` + `e23efdaaa`: real CLI verbs match `04`, `/api/team/*` routes are 9/9 parity with `observability-contracts.md`, every `04` pointer resolves, all four superseded satellites carry ADR-116 banners, and `00`/`03`/`04` frontmatter contracts pass §4.1. Per §7, a clean report lists its checks — all listed in the artifact.
- **No repairs written:** nothing drifted. The uncommitted `docs/00_ADR.md` diff is task 0854's in-flight amendment work — left untouched.
- **Learnings:** written to `/Users/robin/xprojects/spur-new/.spur/run/003152d0-a410-41ad-a94d-1bfac97f0461-wrapup-learnings.md`.

# Wrapup Learnings — run 003152d0 (task 0850 · feature G64)

## 2026-09-14 · Task 0850 — Reconcile superseded authority across ADRs, architecture, and templates

### Conventions

- Supersession is **additive, never destructive**: change the status line (`Superseded by ADR-116`), append an amendment block or banner, and leave decision text, ADR numbers, dates, and feature receipts untouched (R2). Retconning history is the failure mode, not staleness.
- Retired design satellites get a **superseded banner at the head only** — bodies stay as historical record (`workspace-design.md`, `inbox-board-module.md`, `board-module-boundaries.md`, `spur-team-mode-design.md` all follow this).
- Deprecation ≠ removal: docs must match the **shipped** CLI. While `spur team` verbs still run, they keep a deprecation header + per-verb replacement table (`04:143`, `cli-contracts.md:523`, `team.md`); deletion belongs to the cutover commit, not the deprecation commit.
- Superseded authority is repaired **at its owner first** (00_ADR), then derived docs (03 → 04 → satellites → CLI references → init templates). Never patch a derived doc to disagree with its authority.

### Errors fixed / avoided

- **Sequencing trap in the task framing:** 0848 ships a deprecation *warning*, not a removal. Deleting `team.md` / the `spur team` help page during 0850 would have made references contradict the live CLI — exactly what R3 exists to prevent.
- **ADR number allocation race:** next free number (116, after ADR-115) must be re-verified immediately before writing; another feature can land it first.
- G61/G62/G63 shipping without ADRs was deliberate, not an oversight — authoring retroactive ADRs for already-shipped work is the retconning R2 forbids. ADR-116 is scoped to the composition unit only (the thing ADR-052 got wrong).

### Patterns

- Extend the satellite that already owns the attached surface instead of creating a new one: fleet composition went into `project-switcher.md` (it already owns project registry + Board switching) rather than a fresh G6 satellite. Rejected alternative recorded with a revisit condition, not left implicit.
- Transition shims track removal conditions: `team-noun-retired` in `config/transition-shims.json` records "no caller remains" so the cutover commit is evidence-driven, not calendar-driven.
- R2/R5 scope discipline: only owners whose facts changed get touched; `docs/tasks*/` and `docs/features/` are receipts of what was decided *at the time* — their `spur team` references are historical record, not authority.

### Gotchas

- **The portable artifact is `config/config.example.yaml`**, not a doc: `init.ts` seeds it as `~/.config/spur/config.yaml` on first run, so a stale `agent.team` template block teaches the retired composition to every new install (R4). Repo-docs-only propagation is the gap portable propagation exists to close.
- `agent.team.<id>.members` still *parses* during deprecation (`packages/config` reports it via `misplacedGlobalKeys` rather than rejecting) — removal of key + noun is one cutover commit, coordinated with the shim condition.

### Wrapup drift audit (detection evidence, this run)

- Real CLI verbs (`.command()` across `apps/cli/src/commands/`) vs `04` documented surface: match; `spur team` correctly framed as deprecated with replacement table and `up`→no-verb note.
- Server `/api/team/*` routes vs `observability-contracts.md` rows: **9/9 exact parity**; web still calls `/api/team/teams` + `/api/team/processes` (fleet read path).
- All `04` → `docs/design/*.md` pointers resolve (zero missing).
- ADR-116 banners present on all four superseded satellites; `03` §14.3 names fleet.json/FleetService/modules-projects, all of which exist (`FleetService`, `spur projects list --fleet` at `projects.ts:113`).
- Frontmatter contracts for `00`/`03`/`04`: owns/authority/edit_rules/sync match constitution §4.1 verbatim in meaning; `updated_at: 2026-09-14` = last commit `e23efdaaa`. **Zero drift found — no repairs required.**
Doc-evolve wrapup complete. Drift report:

- **docs/00_ADR.md** (authority) — already repaired by task 0854 itself (ADR-042 supersession chain, ADR-086 dated amendment, ADR-116 transitive `**Supersedes:**`); verified against the diff, no further edit.
- **docs/03_ARCHITECTURE.md** — no drift: §14/§14.1/§17 already record the 0849 retirement, `mergeTimeline` deletion, and ADR-116 replacing ADR-052.
- **docs/04_DESIGN.md** — no drift: index rows for all four retired satellites already carry `superseded by ADR-116`; `spur team` deprecation block present.
- **docs/design/*** — three stale claims repaired in live docs:
  - `inter-agent-control-plane.md:24` — `mergeTimeline` row no longer "Display only until G3"; records retirement by 0849, ADR-116 supersession, and the two surviving Projects panes.
  - `inter-agent-control-plane.md:211` — Wave-3 "G3 Board un-merge (feature G3 / ADR-052)" annotated as landed via retirement (0849 deleted the merge; ADR-116 supersedes ADR-052). This closes the review's carried finding #3 on the doc-evolve surface it was assigned to.
  - `project-switcher.md:250` — plain-message consumer re-pointed from the deleted Inbox module to the Projects Conversation tab.
- Checked and deliberately untouched: `cli-contracts.md:460` (`team up` still materializes via shared `materializeRoster` under the deprecation shim — accurate), `data-output-contracts.md:26` (inert reserved draft), feature/task receipts (CLI-gated corpus, out of scope), `board-ui-layout-and-global-agent-bar.md` (A7 draft, not implicated by 0854's authority changes).

Verification: `bun test apps/cli/tests/adr-supersession.test.ts` → 7 pass / 0 fail / 69 expect on the post-wrapup tree. Artifact written to `.spur/run/e19046ce-b73b-4d79-8186-c12134465c80-wrapup-learnings.md`.

# Wrapup learnings

## 2026-09-14

### 0854 — Retire the team-scoped ADRs the fleet model replaced

**Conventions (ADR corpus)**

- Supersession is a status-line edit, never a rewrite: `- **Status:** Superseded by ADR-116 (via ADR-052)` — live authority first, the single-hop chain parenthesized so transitive retirements stay readable. The replacement ADR must name the full set (`**Supersedes:** ADR-052 (and ADR-042 via it)`) plus a `**Retains:**` line so live neighbors are not swept up.
- A decision that survives with stale framing gets an additive dated amendment (`**Amendment (YYYY-MM-DD · ADR-116 / task 0854):**`), not a supersession — superseding a live decision to fix a stale example misstates the corpus (ADR-086's three-layer taxonomy was fine; only its roster carrier moved to `.spur/fleet.json` + `FleetService.materialize`).
- Retired design satellites get a `> **Superseded (ADR-116).**` banner right after frontmatter naming the current surface; the body stays as the historical record (pattern already on workspace-design.md, inbox-board-module.md, board-module-boundaries.md).

**Errors fixed / review craft**

- Pass-2 review hole: the diff-additivity guard's `allowedRemovals` was broader than the change, so an Accepted-bearing status swap passed 7/7. Fix: derive removable lines only from statuses that actually moved (exactly the diff's two `**Status:**` lines).
- Adjudicate handoff mutation claims in two halves — reproduced in substance, refuted in attribution: the named witness mutation already failed pre-fix; the mutation the fix actually closes was the Accepted-bearing swap. Verify which mutation a guard really kills before repeating the claim.
- `computeProofInputFingerprint` folds only spec sections (Background/Requirements/AC/Design/Plan), not Review/Solution — writing the review report does not stale recorded gate evidence. Proved by recomputation, not assumed.
- The diff guard `(e)` is transient by construction (early-returns once committed); the durable committed-state guard is `(a)`–`(d)` + `(f)`. State that explicitly or a later reader mistakes the early return for drift.

**Gotchas**

- Compat surface is recorded, not deleted: `agent.team.*` is still live — it selects autostart members at serve boot (unioned with `SPUR_TEAM_AUTOSTART`), is accepted via `misplacedGlobalKeys`, and its removal is gated by the `team-noun-retired` entry in `config/transition-shims.json`. The cutover commit owns that deletion, not the ADR amendment.
- Feature receipts and the task corpus are CLI-gated; stale derived claims inside them (`G4` receipt, `G64` row) are recorded as findings with owners, never edited in a docs task (R5).
- Doc-evolve wrapup detection found `03`, `04`, and the retired-module satellites already reconciled; residual drift hides in *live* satellites: a non-goals row still saying `mergeTimeline` is "display only until G3", a wave table labeling a landed-via-retirement item `(feature G3 / ADR-052)`, and `project-switcher.md` naming the deleted Inbox module as the plain-message consumer. Repair is one line each, naming current authority (0849/ADR-116, Projects Conversation tab).
- `spur team up` still materializes through the shared `materializeRoster` under its deprecation shim, so `cli-contracts.md`'s description stays accurate — check code before "repairing" a true sentence about a deprecated-but-working verb.
- Wrapup verification: `bun test apps/cli/tests/adr-supersession.test.ts` → 7 pass / 0 fail / 69 expect after the satellite edits (the suite pins `docs/00_ADR.md` only; satellite edits cannot stale it).
Wrapup complete. Drift report:

- **`docs/04_DESIGN.md`** — 1 finding, repaired: "Agents roster two-fact card (0842)" didn't reflect 0853's shipped uptime line; added one paragraph (uptime via `formatUptime`/`data-roster-uptime`, running + derivable `startedAt` only; non-reinstated facets with successors; 0855 owns route+row removal). T3/§6.5; `updated_at` already 2026-09-14.
- **`docs/00_ADR.md`** — clean. Display-facet reinstatement is not a §6.1 architectural choice; ADR-116's 2026-09-14 amendments already own the fleet/successor mechanisms. No T1 entry.
- **`docs/03_ARCHITECTURE.md`** — clean (`rg` for team up/down/SupervisorTab/uptime: zero hits; §14.3's no-new-route invariant holds — uptime derives from poll data already carried).
- **`docs/design/*`** — `board-module-boundaries.md` stale-by-design (ADR-116 supersession banner, pinned at 04:75 — frozen history, untouched); `observability-contracts.md:353-355` rows match the still-present routes (`team/index.ts:250`) — accurate until 0855 removes routes + rows together; `project-switcher.md` and `inter-agent-control-plane.md` carry other tasks' uncommitted edits — collision-guarded, untouched (04 now carries the authoritative fact). Frontmatter contract-verify passed for 00/03/04.

Artifact written to `.spur/run/05e7544a-d3a3-4f79-8ed4-1130510722f3-wrapup-learnings.md`. Learnings follow.

## 2026-09-14

### 0853 — Record ownership for the retired Teams supervisor facets (uptime, live activity, team up/down) [G64, done, verify PASS]

**Pattern — derive display facets from data the existing poll already carries.** Reinstating a
retired roster facet cost one pure helper (`formatUptime` in `apps/web/src/modules/projects/roster.ts:125-145`)
plus one render line (`AgentsView.tsx:239-243`), because `RosterEntry.observed.startedAt` already
rides AgentsView's own `setInterval` tick — zero new fetch, zero new subscription, zero new state.
Before proposing any new fetch/poll for a UI fact, name the real carrier first.

**Gotcha — premise-check the requirement's named mechanism (Q4).** The drafted R3 credited
`useProjectContext` with the roster's live poll; verified against the tree it is a one-shot mount
fetch — the real tick is AgentsView's own interval (`AgentsView.tsx:126`). Auto-refine rewrote R3
to name the actual carrier. Requirements naming a mechanism should be verified against the tree,
not trusted.

**Convention — retirement needs an owner, not silence (0849 R2).** Each facet deleted with the
Teams supervisor tab got an explicit frozen decision with its successor: uptime → REINSTATE on the
Agents roster card (data already reaches the Board); live last-activity → REMOVAL recorded
(MemberDetail read-on-open history is the successor, `ponytail:` sseUrl tailing named as upgrade
path); team up/down controls → REMOVAL recorded (fleet materialization at serve start +
`spur agent stop` are the designed CLI successors, 0848). "Unreachable with no owner" is the
finding shape; "removed with reason + successor" is the fix shape.

**Convention — orphaned surfaces get routed, never silently kept or deleted in a record-only task.**
`POST /api/team/:team/up|down` (`apps/server/src/modules/team/index.ts:250,280`) has no non-test
caller repo-wide; the routes + their server tests + the `docs/design/observability-contracts.md`
rows must be removed together, and that bundle is owned by follow-up task 0855 (created via
`spur task create`, linked from References). Deletion is never smuggled into a decision-recording task.

**Gotcha — make the null case type-honest.** Design sketched `formatUptime(startedAt: string)`;
shipped as `string | null` to mirror `RosterEntry.observed.startedAt`, so AC1's no-uptime case is
encoded in the signature instead of a runtime surprise. The only sanctioned deviation from the
frozen design, recorded in the Solution.

**Gotcha — clock skew in age math.** `formatUptime` returns null for a future `startedAt` (negative
age) — otherwise clock skew renders as negative uptime. Largest two units, never seconds
(`up 4m`, `up 2h 13m`, `up 3d 1h`); injectable `now` parameter keeps tests deterministic.

**Convention — collision guard on shared docs.** `docs/design/inter-agent-control-plane.md` carries
another task's uncommitted changes — never edited here. Same rule held in this wrapup:
`docs/design/project-switcher.md` (0852's in-flight edit) was left to its owner; the authoritative
surface fact was repaired in `docs/04_DESIGN.md` (roster-card section now records the 0853 uptime
line, the non-reinstated facets with successors, and 0855's route-removal ownership) per T3.

**Convention — stale feature corpus conflicts route via tooling.** M2's feature file still demands
"Surface team Up/Down bulk controls in the Teams UI", superseded by G64; flagged via `spur feature`
tooling / operator — never a raw edit, never silently honored.

**Verification receipts.** Five new `formatUptime` cases in `apps/web/tests/modules/projects/roster.test.ts:177-199`
(20 pass / 0 fail); `bun run spur-check` PASS; rg-guards held: no new fetch/subscription in the
roster path, Projects still exactly three tabs (`tabs.tsx` absent from the diff).

**Wrapup doc repair (this run).** `docs/04_DESIGN.md` "Agents roster two-fact card (0842)" was
stale against the shipped uptime line — repaired with one paragraph (T3, §6.5). Clean findings:
`00_ADR.md` needs no entry (display-facet reinstatement is not a §6.1 architectural choice; ADR-116
amendments already own the successor mechanisms); `03_ARCHITECTURE.md` has zero stale up/down /
SupervisorTab references and §14.3's no-new-route invariant still holds; `board-module-boundaries.md`
is stale-by-design under its ADR-116 supersession banner; `observability-contracts.md` rows still
match the live routes until 0855 removes routes + rows in one commit.
Drift audit complete (detection-backed). Task batch = 0855 only.

**Findings & repairs**

| Doc | Finding | Repair |
|---|---|---|
| `docs/04_DESIGN.md:147` | "`up` has no CLI verb at all" — literal contradiction: `spur team up` still registered (deprecated+running, `apps/cli/src/commands/team.ts:106`) | Reworded → "no replacement verb at all" |
| `docs/04_DESIGN.md` frontmatter | v1.74.0 set at `e23efdaa` *before* the task's uncommitted surface edit (§4.3) | Bumped → 1.75.0 |
| `docs/design/observability-contracts.md` | Route rows vs code: 7 = 7 exact match (only prose wildcard `/api/team/*`) | Clean — task already removed the 2 rows |
| `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md` | ADR-116/052 supersession recorded (`a1c647eae`/`7db3fb9ba`); 03 names only surviving routes | Clean — no edit (placement guard: task work stays out of ADRs) |
| `docs/design/cli-contracts.md` | Deprecation banner present (`:523`); up/down bullets accurate (CLI materializes via TeamService, best-effort via surviving routes) | Clean |

No task/feature corpus writes. Artifact written to `.spur/run/6c11f7e9-4f2b-4d57-b00f-11b01ead1faf-wrapup-learnings.md`. Note: working tree still holds 0852 in-flight files (untouched, out of this wrapup's scope).

# Working Learnings — wrapup run 6c11f7e9 (tasks: 0855)

## 2026-09-14 → 2026-09-15

### 0855 — Remove the orphaned POST /api/team/:team/up|down routes (feature G64, done)

Conventions & patterns

- Dead-surface removal contract: plain removal → Hono default 404. No 410 tombstone, no alias, no shim when zero callers exist (0853 R4 repo-wide audit); shims require an objectively checkable removal condition (0849 precedent, reaffirmed in 0855 Q3).
- Capability ≠ surface: `TeamService.materializeTeam` / `teardownTeam` stayed while their HTTP routes died — the deprecated `spur team up|down` CLI verbs call them directly (`apps/cli/src/commands/team.ts:492,537`). G64 R4: a capability must stay reachable until the noun itself retires at the recorded cutover; the shim-removal condition owns that sequencing, not the route cleanup.
- Test removals re-anchor by describe header text, never line number; stub fields used only by removed tests are trimmed only when typecheck/lint flags them (conditional trim, not preemptive).
- T3 same-commit discipline held: the two `docs/design/observability-contracts.md` rows (`:353-354`) were deleted in the same changeset as the route handlers; table rhythm preserved (teams row flows into health row).
- Executable evidence where no standing test exists: live-mount check (`teamModule.mount` + Hono `fetch`, `.tmp-0855-404.ts`) proving both removed paths 404 — a one-off probe script as verify evidence.
- Grep-audit carve-outs are part of the AC: `rg "team/:team/up|team/:team/down"` excluding `docs/tasks*`, `docs/features*`, and ADR/history receipts; remaining hits must be disposition-aware, not silent.

Errors fixed & gotchas

- AC4's literal "zero hits" is carve-out-scoped: `CHANGELOG.md:2069` (immutable historical release note) and `docs/04_DESIGN.md:415` (explicitly records the removal) legitimately remain — both P4 advisories, neither implies live surface. Don't "fix" historical records when sweeping for stale references; sweep with the receipts excluded.
- No standing negative test covers the 404 fall-through after the route describes were removed (review P4). Add one only if the corpus later demands executable coverage for removed paths.
- Pure-deletion diffs still need the conditional-trim check: `tsc --noEmit` + `biome lint` on the touched files proved no orphaned imports/stubs (54 deleted lines in the module, 274 in tests, 0 insertions anywhere).

Wrapup doc-evolve repairs (this run, 2026-09-14)

- `docs/04_DESIGN.md:147` said "`up` has no CLI verb at all" while `spur team up` is still registered (`apps/cli/src/commands/team.ts:106`) — deprecated but running. Literal drift against code and against the same sentence's "all six verbs still run"; reworded to "no replacement verb at all".
- 04 frontmatter was last bumped at `e23efdaa` before the task's uncommitted surface edit; per §4.3 bumped version 1.74.0 → 1.75.0 (`updated_at` already 2026-09-14, today locally).
- Parity check backing the clean report: 7 code routes (`index.ts:41,77,88,99,120,213,250`) exactly match the 7 contract table rows in observability-contracts.md; the only extra string is the prose wildcard `/api/team/*` in the intro sentence, not a row.
- Clean (no repair): `docs/00_ADR.md` (ADR-116/ADR-052 supersession already recorded in `a1c647eae`/`7db3fb9ba`; execution work is placement-guarded out of ADRs), `docs/03_ARCHITECTURE.md` (only surviving routes named), `docs/design/cli-contracts.md` (deprecation banner at `:523`; up/down bullets accurate — CLI materializes locally via TeamService, best-effort start/stop via the surviving `/api/team/agents/:id/*` routes).
## 2026-09-15 — G65 batch (tasks 0856–0861), feature `G65` "Fleet declaration in spur config"

### 0856 — deleting a service can red the gate through coverage, not tests

- Bun's `coverageThreshold` in `bunfig.toml` is enforced **per file** (0.9 functions / 0.9 lines).
  Deleting code that was the *only* coverer of a surviving file drops that file below the floor, and
  `bun test` then exits 1 while printing `0 fail` and **no diagnostic**. The only signal is the
  coverage table in the log (`.spur/run/<wbs>-test-gate.log`); `--findings` stays empty, so the fix
  hop gets a log, not a finding.
- Here the orphaned coverer was `readAddressedSpecIds` in `packages/domain/src/dao/addressed-spec-ids.ts`
  (its only caller was the deleted CLI wiring; its only test was the deleted `legacy-migration.test.ts`).
  The right repair was deleting the now-consumerless export, not adding a test for dead code.
- `spur task record` copies the verdict's evidence strings verbatim into `## Testing`, so bare
  basenames (`loader.ts:337`, `serve.ts:620`) become `L4 Testing: Stale line anchor` warnings. Cite
  repo-relative paths (`packages/config/src/loader.ts:337`) all the way through the answer artifact.

### 0857 — a requirement can be "met" by a placeholder

- R5 said `MemberDetail` renders "the work dir and model from the fleet snapshot". The work dir was
  wired; the model rendered the constant `Executor default`, because `ResolvedFleetMember` carried no
  model while the *retired* feed had surfaced `spec.config.model`. Tests were green and the gate was
  green. Only an independent review found it, and an independent verify confirmed it.
- Lesson: when a requirement names a data surface, verify the data *source* end to end — a rendering
  fallback can make an unimplemented requirement look implemented.

### 0858 — the size precheck cannot see this corpus's requirements

- `task-size-precheck.ts` reported `PASS — 0 R-items, 0 Plan items` for a task with seven requirements
  written as `- **R1** — …` bullets and a five-item `### Plan`. The heuristic that should have forced
  a reviewer-tier executor ("> 6 requirements or ≥ 9 plan items → reviewer, or split") never fires, so
  an oversized task enters implement and dies at the 30-minute host limit — twice, across 42 files and
  six workspaces.

### 0858 / 0860 — the 30-minute dispatch ceiling is a real budget, not a formality

- Multi-workspace implementation (`packages/config` + `packages/app` + `apps/server` + `apps/cli` +
  `apps/web` + docs) does not fit one dispatched implement pass on this platform.
- Observed sequence ×2: dispatch → timeout with a half-migrated tree → resume (same budget) → timeout
  again at the next workstream. The runbook's remedy (stop and record rather than raise the budget
  without sign-off) is correct; the cheapest *recovery* once the tree typechecks is host completion of
  the remainder, because the gate plus the independent review/verify stages still certify the result.
- Practical guidance for the next batch: order the pass so code workstreams land before docs, run the
  gate once at the end, and instruct the implementer to stop at a coherent boundary and report rather
  than be killed mid-file.

### 0860 — a module move can break a consumer that every test covers

- Moving `/api/team/processes` to `/api/processes` dropped the `teamId` key from the payload. The web
  `parseExecutions` requires the key to be present (`null` or string); absent → the whole response is
  rejected and the Processes tab never leaves its loading state. **All tests stayed green** because
  the web fixtures still carried `teamId: null`.
- Lesson: when a route moves, pin the response **key shape** in a server test and feed the *real*
  payload into the *real* client parser. Fixture drift hides wire-contract breaks.

### 0860 / 0861 — two independent stages catch what a green gate cannot

- Both the review and the verify stages independently reproduced the `teamId` break by driving the
  real parser with the real route output; the gate was green throughout.
- Both flagged the help-diagram `TeamSvc` phantom node, which no checker parses (the `help-doc-parity`
  test compares flag sets; nothing renders mermaid). Derived/rendered surfaces are gate-invisible —
  and a name-based sweep lens cannot see a stale label that isn't itself a retired name.

### Corpus — the AC format decides whether coverage is machine-checkable

- The feature-scoped strict preflight (`spur feature check <id> --strict`) is the only place
  `L4.uncovered-feature-scenario` fires, and it aborts a `--feature` batch. It fired for all eight G65
  scenarios because every task stated criteria as prose (`**ACn — …**`) with no `Scenario:` block.
- Fix shape: each task carries the feature's own Gherkin scenarios (titles byte-identical) above its
  task-local rows. Assignment came from each task's existing Background claim plus its requirement
  text — 0856←R5, 0857←R2, 0858←R1/R2/R3/R8, 0859←R4, 0860←R6, 0861←R7.
- A single-line `- **ACn — …** Given …` bullet is **not** machine-declarable: `verify-answer-lint`
  warns that the id matches no task AC label. The parseable forms are a whole-line bold paragraph
  (`**ACn — title**` with the prose on the next line) or a checklist row; the remediation hop's
  answers had to cite either the verbatim scenario title or a short `**ACn` token.

### Harness — engine-only action kinds on the inline path

- `proof.fingerprint` and `run.artifact` are engine built-ins with no CLI surface (ADR-051). The
  faithful inline implementation is a **repo-only scratch script** that imports the app's own
  `computeProofInputFingerprint` and passes the same option set (`cwd`, `taskContent`, `featureContent`)
  — no digest logic reimplemented — plus the documented registration-equivalent check for
  `run.artifact` before `spur task record`.
- The inline run identity comes from `plugins/sp/scripts/inline-run-setup.ts`
  (`<runtime> <mainModule>` form of `spurBin`, i.e. `bun <tree>/apps/cli/src/index.ts`), which also
  gives the `__definitionDigest` that the record-time proof block must match.

Wrapup complete.

**Drift repairs applied** (skill `sp:doc-evolve`, §7.2 auto-repair; docs only — no corpus writes):

| File | Repair |
| --- | --- |
| `docs/00_ADR.md` | frontmatter `1.45.0/2026-09-14` → `1.46.0/2026-09-16` (ADR-117/118/119 content landed without bump) |
| `docs/03_ARCHITECTURE.md` | NEW §27 "Workflow Execution Economy" (compact, §6.4 style: trace parity, stage contracts, gate scope, promotion gate) + `1.47.0` → `1.48.0` |
| `docs/04_DESIGN.md` | frontmatter `1.75.0/2026-09-14` → `1.76.0/2026-09-16` (content already synced) |
| `docs/design/event-tracking.md` | §4 matrix 74/74 → 75/75; added row 75 `workflow.agent.contract-violation` (0870) |
| `docs/design/system-events-human-table.md` | dropped retired `workflow.action.start` from operator + test pins (0869 alias collapse) |

Verified: links resolve, `00:1750` alias mention is ADR-117 decision history (preserved), no residual stale counts. `docs/design/workflow-execution-economy.md` was already current. Artifact written to `.spur/run/27010e57-a163-4258-a4b8-cc7825714cd2-wrapup-learnings.md`.

# Workflow Execution Economy — batch learnings (feature D62, tasks 0866–0875)

Date: 2026-09-16 (all tasks done; commits bc8e52739..de8a43dbe)

## Cross-cutting conventions

- Workflow stage economics, not graph shape, drive machine time: `agent.run` is ~96% of workflow machine time. Every change in the batch was judged by its effect on `agent.run` count/duration, not node count.
- One action boundary keeps exactly one start name and one finish name. Alias pairs (`workflow.action.start`/`.done`) were retired in favor of the verb-form names existing consumers already read (`workflow.action.started`/`.finished`); retired matrix rows stay as strikethrough audit trail.
- The trace is the record of truth; run logs are a human convenience. A structured action trace (`action_runs` row + start/finish `system_events` pair) is owed by whichever surface executes the action — engine subprocess or inline host-session driver alike (trace parity).
- Doc comments in source are contract records: when a digest deliberately excludes a field or a command narrows scope, the WHY lives in the adjacent doc comment (`packages/app/src/services/task-readiness.ts:389`, `scripts/commands/*`) and in the owning design satellite, same commit.
- Census guards track definition counts: `plugins/sp/tests/inline-pipeline-parity-check.test.ts` went 11→8 after 0866 retirements, 8→9 after 0872 added `feature-verification.yaml`.
- Guards keep ≤5 logical commands (composition-gate warn band, zero error-level findings). Named status captures (`gate_status="$(cat …)"`) reduce command counts and read better than repeated inline `$(cat … 2>/dev/null)`.

## Patterns that worked

- Fail-closed status guard (0872): the shell command always exits 0 and writes a status file; the transition guard reads it, so missing/corrupt/FAIL fails closed. Verdicts come from the status, never from command exit codes.
- Parity-by-execution (0874): after refactoring guard predicates, run pre-refactor (baseline fixture) and post-refactor commands against the same recorded var/artifact state cross-product and assert identical routing decisions — executed proof, not inspection.
- Third outcome, not a boolean (0870/0871): a violated `agent.run` post-condition is `contract-violation`, distinct from executor failure, because the executor-failure payload carries no discriminator. Routing distinguishes them at the transition `trigger`.
- Opt-in guards (0871): the `contract-violation` guard is inert unless the definition declares a `contract-violation`-guarded edge; existing definitions unchanged.
- Repair states are cheap and shell-only (0871): a repair edge must not re-dispatch the full stage on its first attempt — the pilot `repair` state records the miss with no `agent.run`. `onError: continue` on the action lets a clean-exit contract miss reach the guards instead of halting.
- Promotion bar as data (0873): promote a candidate only when it projects strictly fewer `agent.run` actions than the canonical declares, citing measured real-run count/duration from `action_runs`/`runs`; `resolve --decision promote` refuses until the canonical actually carries the count. Zero-`agent.run` runs count 0 with an unmeasured (null) duration.
- Smaller honest diff over contract preservation (0875): Option B (unbind `dependencies` from `computePlanningDigest`) beat Option A (move deps application into the pipeline state) because B satisfies idempotence for free and the only digest consumer is also the only writer of the field — a bound value can never signal drift there.
- Shadow-run then delete (0873, ADR-076 amendment): candidate graphs are shadow-run against recorded real-run inputs and promoted or deleted by a named deadline recorded at creation — never a standing `<name>2.yaml`.

## Errors fixed / gotchas

- 0866: retiring definitions (`basic`, `docs-pipeline`, `feature-dev`) required a compatibility surface for batch runs still referencing them; `wrapup-solo` was added in the same change. Real-run evidence: dogfood execution 8 `agent.run`s/run vs 10 inline; mean duration 72.6s vs 48.3s.
- 0867: workflow progress moved to the `runs`/`action_runs` projection (`projectWorkflowProgress`, `run-progress.ts:99`); the `planningWorkflowProgress` table is retained only for retired v1 writers — do not read it for current state. CLI reads the `workflow_progress` view.
- 0868: nested `agent.run` dispatch needs `trigger_run_id` correlation so the trace keeps one boundary = one start/finish pair even when a stage dispatches another action.
- 0869: event renames must update consumer-facing docs and test pins the same commit; the alias collapse left two stale `workflow.action.start` pins in `docs/design/system-events-human-table.md` (operator + test pins) — repaired in this wrapup.
- 0870: `workflow.agent.contract-violation` was missing from the event-tracking 5W1H matrix (claimed 74/74) — repaired to 75/75 in this wrapup; emitters `agent-run.ts:36` (`contractViolation`) and `observability.ts:272` (event map).
- 0872: the adr-supersession test was repo-wide, not task-local — relocated to `repo-wide-tests/` (not rewritten), fixing its repo-root anchor in the move. A per-task pipeline must not host a check that can fail for a reason the current task did not cause (ADR-119 scope rule).
- 0874: the 455-character `verify → record` jq predicate was the legibility floor; one `and`-clause per line plus renamed capture (`V` → `verdict`). Proof-chain test assertions needed updating because they pinned definition text, not just behavior.
- 0875: binding `dependencies` into `computePlanningDigest` made every dep application look like drift (digest stale → refine degradation). The forbidden fix (rebinding the digest after deps) would mask all other post-preparation changes — kept the independent ready-checklist/checker coverage instead.
- Wrapup itself (this session): the batch landed 00/03/04 content without bumping frontmatter version/updated_at, and 03 had zero coverage of the new invariants — added compact §27 "Workflow Execution Economy" (ADR-117/118/119 + ADR-076 amendment) per constitution §6.4 style. Drift in doc-sync batches concentrates in frontmatter metadata, audit matrices, and naming pins — check those three specifically.
Drift audit complete per sp-doc-evolve §7. Two real drift findings, both repaired; five surfaces verified clean with the detection commands that produced zero delta. Batch task list resolved to WBS **0871** (only entry in the normalized capture).

**Drift report**

| Doc | Code says | Doc said | Authority | Repair |
|---|---|---|---|---|
| `docs/design/workflow-composition-contract.md` | Per-action `onError: fail\|continue` shipped in both dialect schemas (0871: `state-machine-workflow.schema.json:165`, `transition-flow-workflow.schema.json:144`) | `softFail` bullet claimed the schema "exposes no `onError`" | 03 §20.2 points here for exact shapes | Bullet rewritten: both knobs documented, `softFail` keeps the `resultFile` guarantee |
| `docs/design/workflow-execution-economy.md` | `contract-violation` routing shipped (guard builtin at `builtins.ts:77`, pilot edges in `wrapup-pipeline.yaml`, event at `event-tracking.md:121`) | §3 in proposal tense ("Today … indistinguishable"); header `Status: proposed` vs Accepted ADR-117/118/119 | ADR-118 is authority; this is its declared detail target | §3 moved to shipped state with the opt-in mechanism + 0876 handoff; status split honestly (§5 gate still pending on 0873/0876) |

**Clean (no repair):** `docs/00_ADR.md` ADR-118/119/120 · `docs/03_ARCHITECTURE.md:1038-1041` · `docs/04_DESIGN.md` index rows · `docs/design/event-tracking.md` · `docs/design/workflow-run-log.md`.

**Out-of-scope note (not committed):** the same false "no `onError`" claim also lives in a code comment at `packages/app/src/workflow/actions/command-gate.ts:46` — needs a code change, not a doc edit.

No task/feature corpus writes. Diff: 2 files, +22/−12. Artifact written to `.spur/run/fadca099-25a7-4884-a4ae-923cd0239775-wrapup-learnings.md`.

# Working learnings — wrapup run fadca099 (batch: task 0871)

## 2026-09-16 — Task 0871 (feature D62): route a contract violation to a repair edge, piloted on wrapup-pipeline

### Conventions

- New workflow guard kinds register as Spur builtins on the workflow host: `ContractViolationGuardRunner` (`packages/app/src/workflow/guards/contract-violation.ts:19`) registered at `packages/app/src/workflow/builtins.ts:77`. The guard passes iff the prior action's `data.outcome === 'contract-violation'` and reports `contract`/`observed` for the trace.
- Dialect parity is a same-commit rule: a new action-level capability (`onError: fail | continue`) lands in BOTH dialect schemas — `apps/cli/schemas/state-machine-workflow.schema.json:165` and `apps/cli/schemas/transition-flow-workflow.schema.json:144` — plus the inline-driver parity set (`plugins/sp/scripts/inline-pipeline-parity-check.ts:46` gains `action-ok` and `contract-violation`) and the driver reference (`plugins/sp/skills/spur-dev/references/inline-pipeline-driver.md:28`).
- New outcomes are opt-in and inert by default (R4): a graph changes behavior only when it authors a `contract-violation`-guarded edge; definitions without the edge are unchanged.
- Evidence vocabulary stays layered: routing decisions are distinguished at the transition `trigger` (`contract-violation` vs `executor-failure`) alongside 0870's `workflow.agent.contract-violation` run-log line, with the action trace carrying an `outcome`/`contract`/`observed` triple.
- ADR-118's repair constraint shapes the graph: the repair edge must not re-dispatch the full `agent.run` stage on its first attempt — the pilot's `repair` state (`config/workflows/wrapup-pipeline.yaml:222`) is a cheap shell that only records the miss, and `learnings-append` was moved out of `doc-sync` into its own state so the append cannot be blamed for the stage's failure.

### Errors fixed

- `doc-sync` `agent.run` previously hard-failed the whole wrapup run on a clean-exit contract miss; the pilot hop now declares `onError: continue` (`config/workflows/wrapup-pipeline.yaml:182`) so transition guards read the result and route: contract violation → shell-only `repair`, success → `learnings-append`, executor failure → existing `failed` routing (trigger `executor-failure`).
- A false schema claim ("the shipped action schema exposes no `onError`") had propagated into two surfaces: `docs/design/workflow-composition-contract.md` (the `softFail` bullet) and a code comment (`packages/app/src/workflow/actions/command-gate.ts:46`). Once 0871 added `onError`, both became false. The design doc was repaired in this wrapup run; the code comment is flagged as out-of-doc-scope residue for a follow-up code change.

### Patterns

- Name the failure population before routing it: 0870 made the contract violation a distinct, traceable stage outcome; 0871 routed it. Splitting the work keeps executor-failure retry semantics untouched (ADR-118's rejected alternatives: merging stages raises per-failure cost; finer FSM states change when a failure is observed, not what it costs).
- Promotion discipline (ADR-076 amendment): the pattern spreads to other `agent.run` stages only after task 0873's promotion gate consumes measured real-run data — never synthetic fixtures (R5).

### Gotchas

- A "real-run evidence" acceptance conjunct is structurally unverifiable in the same task that ships the edge: no real contract violation can occur before the edge lands. The verify verdict was recorded honestly as PARTIAL (exactly one conjunct) in `.spur/run/0871-verdict.json` — not rewritten to PASS — and the task closed via the documented F6 provenance override with the partial recorded in `done_reason`.
- The outstanding conjunct has a named owner: task 0876 records the pilot's first real-run routing decision and feeds the measurement to 0873's promotion gate. If the F6 closure call is wrong, revert 0871 to `testing` and let 0876 carry R5.

## 2026-09-17 — Doc-drift wrapup over the 0871 surface (this run)

- Drift found and repaired: `docs/design/workflow-composition-contract.md` `softFail` bullet asserted the action schema "exposes no `onError`" — false since 0871; rewritten to describe both knobs (`softFail` keeps the gate-specific guarantee that `FAIL` reaches `resultFile`; `onError: continue` is the general per-action routing path).
- Drift found and repaired: `docs/design/workflow-execution-economy.md` §3 still spoke in proposal tense ("Today … indistinguishable in the trace") after the routing shipped; rewritten to shipped state with the opt-in mechanism, pilot pointer, and 0876 handoff. Frontmatter `Status: proposed` contradicted Accepted ADR-117/118/119; updated to in-flight split (§2/§3/§4 shipped via 0870–0872; §5 promotion gate pending on 0873/0876 evidence).
- Verified current, left untouched: `docs/00_ADR.md` ADR-118/119/120; `docs/03_ARCHITECTURE.md:1038-1041` (ADR-118 summary names `contract-violation`, the repair edge, and the wrapup pilot); `docs/04_DESIGN.md` index rows (economy, run log, composition contract); `docs/design/event-tracking.md:121` (`workflow.agent.contract-violation`, added 0870); `docs/design/workflow-run-log.md` (sink/marker-level contract, no line-kind catalogue to extend).
- Audit method that paid off: grep the exact change surface (guard files, schema diffs via `git log -S`, task anchors) against the docs that point at them (ADR "Detail:" targets, `03` "Exact shapes live in" pointers, `04` index rows) — every finding was a code-reality vs. doc-claim contradiction with a file:line on both sides; no speculative rewrites.
**Wrapup complete.** Batch = task 0898 only. Drift audit found 3 defects, all repaired (diff: 3 files, +5/−5):

1. `docs/design/session-pinned-dispatch.md:80` — bullet described resumeById:false as unconditional "fresh per stage + `executor-no-resume` warning"; the token is phantom (source grep: doc-only hit) and 0898 made resume-only `continue` fail pre-spawn as the ADR-118 violation. Rewritten to shipped behavior (`session: 'fresh'`, `__agentSession: 'no-resume'` sentinel, pre-spawn gate, with-input carve-out).
2. `docs/00_ADR.md` frontmatter — ADR-121 landed 09-17 (cf44cbefa) but `updated_at` said 09-16; refreshed + 1.46.0 → 1.47.0 (§4.3).
3. `docs/04_DESIGN.md` frontmatter — same commit added the index row; refreshed + 1.76.0 → 1.77.0.

**Clean:** `docs/03_ARCHITECTURE.md` (ADR-118 invariant block consistent, dates match last touch); `docs/design/planning-workflow-contracts.md` was already correct from 0898's same-commit T3 edit; 04 → satellite anchors resolve. No task/feature corpus writes. Verification: `git diff` surgical; frontmatter dates ≥ content commits; no rule owns these files.

Artifact written to `/Users/robin/xprojects/spur-new/.spur/run/cad76019-a5e7-4789-b527-0c95aba762e8-wrapup-learnings.md`:

# Wrapup Learnings — run cad76019 (batch: 0898)

## 2026-09-17 — Task 0898: Harden capability gating boundaries and coverage (B8)

### Conventions

- Reuse the B8 R4 pair (`evaluateSessionCapabilities` + `AgentRunActionRunner.contractViolation`) for any new session-capability gate — never introduce a new `ContractName` or error shape (`agent-run.ts:41` owns `'requiresCapabilities'`).
- Capability gating stays in the action runner, not `AgentService` — boundary integrity; the service remains dispatch-only.
- Fail closed **pre-spawn**: name the missing axis before any subprocess (`runTraced` unreached), citing ADR-118 and the agent label; carry the record's `note` in `gate.reason` for operator diagnosis.
- Unknown-agent fail-open (`sessionCaps === undefined`) is a documented design invariant — every change to the gate carries an explicit regression guard for it.
- Test literals byte-match implementation strings (copy-literal-strings rule): assertion literals are copied from `capability-attestation.ts`, not paraphrased.
- T3 same-commit discipline: an `agent.run` contract behavior change ships with its owning satellite sentence in `docs/design/planning-workflow-contracts.md` (session-axis paragraph) in the same commit.

### Errors fixed / gotchas

- Design-to-implementation drift on the doctor selector: Design named `agent doctor coder` for text mode, but a **role** selector renders `renderRoleLadder`, which has no CAPS column — the CAPS cell with the `⚠` staleness suffix lives only in full-mode `renderDoctorTable`. Fixed by reading full mode in text tests; JSON mode keeps the role selector (returns `capabilities`/`capabilityStale` per agent).
- Design prose drift on the happy path: pass-case `reason` was said to name the agent, but the implementation returns `reason: ''` with the agent named in `observed`. Resolved toward the implementation per the copy-literal rule; no code change.
- Parallel-work hazard: B6/0893 owns `packages/app/src/services/agent-service.ts` in another worktree — this task kept zero diffs on that file and header-locates the CAPS column (robust to new columns) instead of fixed column indices.
- Gate ordering matters: the pre-spawn check must precede both the input guard and the `flags.continue` suppression; strict `continueFlag === true` is load-bearing — the session latch can never reach the branch because the latch itself requires `resumeSupported` (`agent-run.ts:291`), so only explicit `continue: true` gates.
- Red→green confirmed: R1(a) (gemini + `continue` + no input) failed before the fix and passed after — the test encodes WHY (no prompt exists to fall back to).

### Patterns

- Decision-table coverage for capability evaluators: no session axis / all true / declared false + note / missing record / multi-miss joined with `; ` in `SESSION_CAPABILITY_AXES` order, plus parser acceptance of all four session axes.
- Real-CLI subprocess harness over mocks for surface tests: frozen text assertions (header-located CAPS cell, `r✓`…`⚠`) + JSON object assertions (`verifiedAgainst`, `supportsResumeById`, `capabilityStale`) + byte-identical stderr invariant (diff adds lines only).
- Cheapest guard shape: one pure-function call on an already-failing path — zero happy-path cost, no new state.

## 2026-09-17 — Doc-evolve wrapup (drift repairs over 0898's surface)

- Phantom token gotcha: `docs/design/session-pinned-dispatch.md` described a per-run warning `executor-no-resume` that exists **nowhere in source** (`rg` across `packages/ apps/ config/` → doc-only hit). Detection-before-repair: grep the token before documenting/repairing around it. Bullet rewritten to shipped behavior: fresh dispatch with `session: 'fresh'` + `__agentSession: 'no-resume'` sentinel; resume-only `continue` fails pre-spawn as the ADR-118 violation.
- Frontmatter staleness is real drift: commit cf44cbefa added ADR-121 (00, 31 lines) and a 04 index row on 09-17 but left `updated_at: 2026-09-16` — §4.3 requires refreshing `updated_at` and bumping the minor version when content changes. Check `git log -1 -- <doc>` against frontmatter dates at wrapup.
- Authority ordering held: `planning-workflow-contracts.md` (agent.run contracts owner) was already correct from the same-commit T3 edit; only the conflicting projection (`session-pinned-dispatch.md:80`) and the metadata blocks (00, 04) needed repair. `docs/03_ARCHITECTURE.md` clean — its ADR-118 invariant block and dated frontmatter needed no edit; unchanged owners get no ceremonial edit.
Wrapup complete.

**Doc-evolve repairs** (detection-backed, §7 protocol; 2 files changed, no corpus writes):

- `docs/design/session-pinned-dispatch.md` §5 — the design-time sketch table ("to be verified, LOW confidence `?`") contradicted the shipped `ts-ai-runner@0.4.68` record (sketch said codex `resumeById: false`; 0888 shipped `true` via `exec resume <id> <prompt>`). Replaced with the landed record; upstream record named SSOT.
- `docs/design/cli-contracts.md:471` — dangling `ADR/0127` citation (no such ADR; born in renumbering commit 5f4b7a33a) → repointed to `agent-doctor-inspection-surface.md` §4, the real owner of the liveness-only auth gate.
- Clean: `00` (ADR-121 generic and accurate — 0899 is a refinement, not a reversal), `03` (no stale statements; `≥0.4.57` floor holds), `04` (all anchor pointers resolve; unchanged index = synchronized), `cli-contracts.md` capability section (0899 wording already landed).
- Verification: `git diff --stat` shows only the two design files; superseded strings confirmed gone.

Learnings for tasks 0888/0889/0899 extracted below and written to `.spur/run/2778f031-68de-4729-be9a-6ab2f11364db-wrapup-learnings.md`:

# Wrapup learnings — run 2778f031 (doc-evolve wrapup + tasks 0888/0889/0899)

## 2026-09-18

### 0888 — ts-ai-runner `AgentSessionCapability` extension + 0.4.68 release (B8, P1, done)

Conventions / patterns:

- Extend a shared type in place rather than adding a parallel type: the accessor (`getAgentSessionCapability`) and every Spur consumer already import `AgentSessionCapability`; a second type would need a second accessor and a merge rule (`docs/design/session-pinned-dispatch.md` §5).
- Capability-matrix contract: every `false` row carries a `note`; unverifiable rows are `false` + `verifiedAgainst: 'unverified (CLI not installed)'`, never guessed `true` — the matrix exists to stop silent degradation.
- `verifiedAgainst` is a plain raw CLI-version string, so Spur can compare it without a runner-side semver/date model.

Errors fixed / gotchas:

- Lockstep upstream releases: ai-runner 0.4.68 declares sibling `ts-*` packages `^0.4.68`; leaving Spur's sibling pins at 0.4.67 produced duplicate ts-infra copies and a nominal `EventBus.syncHandlers` type clash in `packages/app` typecheck. Fix: align all eight `workspaces.catalog` pins + root dep in the same change, then `bun install` to move `bun.lock`.
- Release order that worked: upstream feat commit → release commit + npm tag `@gobing-ai/ts-ai-runner-v0.4.68` + CI green → Spur catalog pin bump → runtime smoke (`getAgentSessionCapability('codex')`, `getPromptCommand({sessionId})` argv).

### 0889 — Spur consumes the record: affinity, doctor `--json`, attestation, stale warning (B8, done)

Conventions / patterns:

- Record-driven affinity: no agent-name conditionals on the resume path; canonicalize via `resolveAgentName`; `supportsResumeById: false` suppresses the resume latch, `flags.sessionId`, and `flags.continue`; result records `session: 'fresh'` and writes `__agentSession: 'no-resume'` with no `__agentSessionId` so downstream steps never arm a latch against an incapable agent (0406 exit-2 fallback stays as the safety net for record-unknown binaries).
- Attestation extends in place: `SESSION_CAPABILITY_AXES` in `packages/config` (4 session + 4 execution axes = 8-token vocabulary); `evaluateSessionCapabilities` fails closed — a `false` row or missing record satisfies neither `available` nor `enforced`; gate runs BEFORE any spawn and returns the ADR-118 contract-violation outcome naming executor + axis.
- Defense-in-depth: the per-attempt capability gate in `agent-service.ts` also evaluates session axes, so an escalation cannot land on an incapable executor (exit 2 pre-spawn).
- Doctor surface: `DoctorRow.capabilities` (record verbatim, `note` included) + `capabilityStale`; compact `CAPS` column `r✓d✗s✓o✗` with `—` for runner-unknown binaries; JSON stays stderr-clean while text mode warns.

Errors fixed / gotchas:

- Task-text discrepancy rule: design prose said "two enum members" but R4 listed four session axes — requirements win; all four admitted.
- Behavior-encoding tests must track upstream record changes: the 0451 codex second-hop test needed an annotation because codex became resume-capable post-0888.
- Guarded resolution (`try/catch` around executor `resolve`) keeps legacy behavior for test fakes without a `resolve` method.
- Do not assert "no warning on stderr" broadly in host-real doctor tests — any host whose installed CLI version legitimately differs from the record would warn and fail (0899 Q3 kept the narrowed usage-scoped form).

### 0899 — doctor capability-staleness compares version cores (B8, P3, done)

Conventions / patterns:

- Compare contract: normalize both sides with `VERSION_CORE = /\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?/` and string-compare cores; no semver ordering, no semver dependency — works for date versions (`2026.6.11`). Branding decorations (`2.1.274 (Claude Code)`, `codex-cli 0.154.0`, `omp/18.2.3`) are not drift.
- Token-less values (`unverified (CLI not installed)`) extract no core → `capabilityStale: null`, never warns: unverifiable is neither fresh nor stale, and only an upstream re-verify can act on it.
- Root-cause fix lives in the shared `sessionCapabilityFor`, not at rendering call sites — one guard covers table, detail, role-ladder, and JSON.
- Test versions derive from `getAgentSessionCapability` instead of hard-coded strings, so upstream re-verification doesn't break tests.
- Supersession discipline: 0899 Q1 explicitly supersedes 0889's design line "no semver parsing — a mismatch of any kind is worth a warning" and records why (exact compare was the bug; informational-only mismatch buries real drift; token extraction is not semver ordering).

Errors fixed / gotchas:

- Exact string compare warned on nearly every host; the doubled binary name in the warning text was the visible symptom users reported.
- A concurrent refine superseded this task's own earlier Solution draft ("exact-compare fallback") mid-flight — implemented null-on-missing-core instead; the conflict note is recorded in the task Solution.

### doc-evolve wrapup (this run) — drift report

Findings and repairs (detection: `rg` over real CLI/config surface, shipped record read from installed `@gobing-ai/ts-ai-runner@0.4.68`, anchor resolution, frontmatter vs `git log`):

- `docs/design/session-pinned-dispatch.md` §5 — REPAIRED: the design-time sketch table ("Initial rows, to be verified per CLI at implementation; LOW confidence marked ?") contradicted the shipped record (sketch: codex `resumeById: false` interactive-only; shipped 0.4.68: `true` via non-interactive `exec resume <id> <prompt>`). Replaced with a landed-record paragraph naming the upstream record as SSOT — no duplicate ledger.
- `docs/design/cli-contracts.md:471` — REPAIRED: dangling citation `ADR/0127` (no such ADR exists; born in renumbering commit 5f4b7a33a). Repointed to `agent-doctor-inspection-surface.md` §4, the actual owner of "auth removed / liveness-only gate".
- `docs/00_ADR.md` — clean: ADR-121 stays generic and accurate; 0899 is a refinement, not a reversal, so no superseding decision; numbers/dates preserved.
- `docs/03_ARCHITECTURE.md` — clean: attestation/quota statements still true; `ts-ai-runner ≥0.4.57` is a floor and still holds; no capability enum listed to go stale.
- `docs/04_DESIGN.md` — clean: all doctor/cli anchor pointers resolve; satellite edits with unchanged index pointers are synchronized (§5).
- `docs/design/cli-contracts.md` capability section — already in sync: 0899 wording landed at contract level (core compare, unverifiable ⇒ null) and no exact warning sentence is quoted.

Gotchas:

- Task files under `docs/tasks5/` are historical records — superseded phrasing ("mismatch of any kind") lives there and must never be rewritten.
- Design satellites carry no YAML frontmatter (H1 + metadata bullets), so the §4.3 `updated_at` contract applies only to the numbered key docs.
Wrapup complete. Drift repaired in 7 files, committed as `15b72e31b` (`docs(wrap)`, hooks green):

- `docs/design/executor-availability.md` — ownership schema, `setExecutorAvailability` signature (§3 renamed to Availability updater), 0048 columns + owner-scoped drain precedence (§5), recovery supersession + run-once producer (§4), §1 owner table + "no public CLI" claim corrected; frontmatter 1.2.0 / 2026-09-18.
- `docs/03_ARCHITECTURE.md` §25 — all four stale paragraphs rewritten (object form, layer-targeted updater, 0048, quota/probe-only recovery, usage producer).
- `docs/design/cli-contracts.md` — new `spur agent usage` contract row + anchor; doctor row gains provenance columns and `availability`/`usage` JSON facts.
- `docs/design/configuration-contracts.md` — updater bullet renamed to `setExecutorAvailability` with layer semantics (old wrapper deleted 0892).
- `docs/design/agent-doctor-inspection-surface.md` — new §3.5 (provenance + usage snapshot).
- `docs/design/harness-surface-governance.md` — duplicate stray consent row after §5 deleted; in-table ADR-051 row retained.
- `docs/04_DESIGN.md` — usage pointer row. `docs/00_ADR.md` needed no edit (ADR-111 unchanged; ADR-121 already owns B6 decisions).

Verification: stale-string sweep clean across scope; single consent row; anchor `spur-agent-usage---dry-run---source-name---json---json-envelope` matches between `04` and `cli-contracts`; table pipe escaped. Pre-existing uncommitted 0899-era files (`.spur/memory/*`, `session-pinned-dispatch.md`, tasks5/0888–0899, B8 feature) were left untouched — not this run's evidence. Learnings written to `.spur/run/d39d0f49-685a-4070-acae-dd676b5230a0-wrapup-learnings.md`.

# Working learnings — B6 executor availability (WBS 0890–0893)

## 2026-09-17

### 0890 — availability ownership (widen `agent.executors[].disabled`)

- Convention: `disabled` accepts `boolean | {owner: 'quota'|'probe', since: RFC3339, reason}`; a bare `true` is equivalent to `{owner: 'operator'}`. `owner: 'operator'` is human-only — never valid in automatic writes; automatic callers must pass the object form.
- Pattern: single reader — all code reads availability through `normalizeExecutorAvailability` (packages/config); never raw truthiness on the flag.
- Migration 0048 adds `owner`, `layer`, `skipped_reason` to `agent_executor_updates`; drain precedence: operator-owned rows survive quota updates as classified `skipped_reason` no-ops (never auto-re-enabled).

### 0891 — global-layer updater + quota recovery

- Pattern: `setExecutorAvailability({layer, projectRoot, executor, disabled})` targets the layer that actually DECLARES the executor — project fragment wins when both layers declare the name; `layer` in the request is a hint, not the final target.
- Global writes hit `~/.config/spur/config.yaml` through the identical backup + atomic-rename + conflict-detection path; the untouched layer stays byte-identical; loader cache invalidation covers both layers.
- Recovery ownership: `agent.quota.recovered` upserts `disabled: false, owner: 'quota'` and applies only when the current owner is `quota`/`probe` — operator-owned disables survive.

### 0892 — `spur agent usage` run-once producer

- Convention: the only proactive quota producer is a run-once public verb; an external scheduler (cron/launchd) owns invocation; `spur serve` never runs it (test-asserted) — no poller, no timer.
- Snapshot contract: `~/.config/spur/agent-usage.json` = `{captured_at, source, providers, raw}`; `SPUR_AGENT_USAGE_SNAPSHOT` overrides the path in tests.
- Producer observations enter the drain as synthetic quota events with `owner: 'quota'`; `--dry-run` prints would-be changes and writes nothing.
- Gate: new public verb needs a consent row in harness-surface-governance.md §4 per ADR-051, with the rejected shape recorded (`spur agent doctor --refresh-usage` — mixing read-only inspection with a write).

### 0893 — doctor provenance + usage snapshot

- Doctor renders OWNER/SINCE/REASON on disabled rows only (`—` otherwise); header grew to `STATUS EXECUTOR AGENT MODEL TIER VERSION CAPS ROLES OWNER SINCE REASON`.
- `--json` adds per-entry `availability {disabled, owner|null, since|null, reason|null}` plus top-level `usage` snapshot report (`usage: none` when absent — informational, never a warning; ≥6 h = stale). Doctor stays read-only.

## 2026-09-18

### Wrapup / doc-sync gotchas

- Stale linked binary pitfall: `spur` on PATH lacked `agent usage` — verify CLI facts against source (`bun run apps/cli/src/index.ts`), not the installed binary, before writing contract docs.
- Drift pattern: a duplicate consent row landed OUTSIDE the §4 table (after §5) in harness-surface-governance.md, citing ADR-121, while the correct in-table row (ADR-051) already existed — same grant recorded twice. Consent citations: ADR-051 owns public-surface consent gating; ADR-121 owns headless session-pinned dispatch (it narrates the producer but is not the consent authority).
- Satellites go stale in both directions — content AND frontmatter (version/date). executor-availability.md drifted in §1 (owner table + "no public CLI" claim), §2 ("accepts only booleans"), §3 (old updater name/signature), §5 (column list), while §6 was already synced.
- Deleted-wrapper sweep: `setProjectExecutorDisabled` was generalized in 0891 but the configuration-contracts.md satellite still documented the old name — "kept only while a caller exists" wrappers need a deletion pass (0892 deleted it; docs caught up only at wrapup).
- `spur agent doctor --refresh-usage` is the canonical example of the rejected shape: refresh belongs to an explicit producer verb, doctor stays read-only.
- GFM gotcha: escape literal pipes inside code spans in table cells (`boolean \| {owner, ...}`) or the cell splits.
Doc-evolve wrapup complete. Drift report (detection: `rg` doc mentions vs code surface, satellite §8 obligations, frontmatter vs `git log`):

| Doc | Finding | Repair |
| --- | --- | --- |
| `docs/03_ARCHITECTURE.md` §19 | Satellite §8 obligates resolve-once + ownership invariants "when B6/B7 ship" — shipped in abb745673, §19 silent | Added run-scoped dispatch paragraph + invariants 5–7 (ownership, resolve-once/single re-resolve, session policy + capability gate); Shapes line cites `agent-service.ts`; frontmatter 1.49.0 / 2026-09-18 |
| `docs/design/workflow-composition-contract.md` | Shipped `session: reuse \| fresh` stage option absent from rule 5 | Documented role defaults + declaration-in-trace + `freshSession: true` precedence (verified against `agent-run.ts:323`) |
| `docs/00_ADR.md` | Clean — ADR-121 matches shipped reality; task completion never justifies an ADR entry (§5/§6.1) | None |
| `docs/04_DESIGN.md` | Clean — index pointer unchanged ⇒ synchronized (§5) | None |
| `docs/design/session-pinned-dispatch.md` | Clean — updated same-commit as B7 (abb745673) | None |

Committed `5de7e6ee6` (conventional hooks passed). No task/feature corpus written. Learnings artifact written from tasks 0894/0895 (normalized capture, WBS ids only — no raw-input re-parse). Learnings follow.

# Working learnings — B7 run-scoped executor session pins (batch wrapup, run f0d3a226)

## 2026-09-18 — task 0894 (run-scoped executor pins, coder-reuse / reviewer-fresh policy)

- Convention — run vars are the pin store: `__executor.<role>` and `__session.<role>.{dir,id}` live in workflow run vars because they already survive pause/resume and are visible in `workflow trace`; no new store was created (reuse-before-create). Legacy `__agentSessionDir`/`__agentSessionId` remain only for invalid roles.
- Convention — stage isolation is declared policy, not a process side effect: `session: reuse | fresh` on `agent.run`, defaults by role (coder → `reuse`; reviewer/planner/scribe → `fresh`); a reviewer stage may explicitly declare `session: reuse`. `spur workflow validate` rejects any other value (closed vocabulary). The trace records the declaration source (`default | declared`).
- Pattern — resolve once at the pipeline seam: task-pipeline `precheck` / idea-pipeline `start` resolve every declared role exactly once (doctor.probe with an injected `agentService` writes the pins); the per-stage path performs no doctor/detection call. The test asserting doctor invocation count == 1 after precheck is the guard worth copying.
- Pattern — capability gate: a runner record with `supportsResumeById: false` gets fresh dispatch with no `--resume`/`--session-id` flag emitted; one warning `workflow.executor-no-resume` per run (not per stage) via the `__executorNoResumeWarned` latch; a resume-only step (`continue: true`, no `input`) against such a record fails pre-spawn per the ADR-118 `requiresCapabilities` contract.
- Error fixed (P0) — roles-mode wiring: `DoctorProbeActionRunner` needed `agentService` threaded through `builtins.ts`; without the injection, precheck-time pin resolution silently fell back to per-stage behavior. When adding constructor deps to action runners, check the builtins registration seam.
- Gotcha — workflow YAML is bundled: edits to `config/workflows/*.yaml` are not live until `bun run --filter @gobing-ai/spur build:bundle` regenerates `apps/cli/config/`; verify the regenerated output is byte-identical to intent.
- Gotcha — corpus token vs code name: design/task token `pin-reresolved` is implemented as camelCase `pinReresolved` end-to-end; consistent, cosmetic — do not "fix" one side.
- Invariant kept — ADR-047 precedence: an explicit session pin never emits a global continue; role-slot write-back via `discoverSessionId` preserves this.

## 2026-09-18 — task 0895 (pin invalidation, trace columns, exact E6 mapping)

- Pattern — invalidation is a read, not a subscription: before each `agent.run` the pinned executor's availability is read through the same loader the drain invalidates (`reloadAgentConfig` cache invalidation); one cheap read per stage beats event plumbing.
- Pattern — re-resolve exactly once per run per role: first mid-run disable re-resolves (records `pinReresolved` + owner/reason, forces the stage fresh via `pinReresolved !== undefined`); a second disable means the tier ladder is exhausted and the stage fails loudly with the ADR-118 outcome instead of hunting.
- Pattern — trace fields go end to end or not at all: `executor`, `sessionId`, `session: reused | fresh` flow action result → `TRACE_RESULT_FIELDS` (workflow-service) → projection copy loop → CLI `workflow trace --json` envelope + k=v table rendering. `sessionId` is omitted (never falsified) when a stage has no session id yet.
- Pattern — E6 exact mapping by construction: dispatch supplies `flags['run-id'] = context.runId` and the agent-accepted `flags.sessionId`; a supplied id skips watermark observation and the observer writes `exactness: 'exact', mechanism: 'supplied'` — heuristic matching never enters the resumed-stage path. One observer per dispatch ⇒ one mapped row.
- Convention — gate receipts: `bun run spur-check` exit 0 (8540 tests / 484 files); verify is verdict-based PASS with per-requirement file:line evidence; coverage is N/A in this pipeline (say so, don't fake it).

## 2026-09-18 — wrapup doc-evolve (drift audit + repairs, commit 5de7e6ee6)

- Detection pattern — audit T3 drift against the design satellite's own §8 same-commit obligations: `rg` the obligation lines ("add … when B6/B7 ship", "when the tasks land"), cross-check doc mentions vs the real code surface (`rg "session:|freshSession|__executor\." code`), and compare frontmatter `updated_at` vs `git log -1 -- <doc>`. This turned two candidate drifts into confirmed findings with zero prose guessing.
- Repair 1 — `docs/03_ARCHITECTURE.md` §19 gained the run-scoped dispatch paragraph + enforceable invariants 5–7 (ownership recovery limited to `quota | probe`; resolve-once with single re-resolve; role-default session policy with capability gate) and the Shapes line now cites `agent-service.ts`. Frontmatter bumped to 1.49.0 / 2026-09-18 per §6.4.
- Repair 2 — `docs/design/workflow-composition-contract.md` rule 5 now documents `session: reuse | fresh` (role defaults, declaration recorded in trace) and pins the precedence: `freshSession: true` remains the action-level hard guarantee and wins over a declared `session: reuse` (verified in `agent-run.ts`: `freshSession = options.freshSession === true || sessionPolicy === 'fresh' || pinReresolved !== undefined`).
- Audited clean (no edit justified) — `docs/00_ADR.md`: ADR-121 matches shipped reality and tasks completing an accepted decision never justify an ADR entry (§5/§6.1); `docs/04_DESIGN.md`: satellite index pointer unchanged ⇒ synchronized (§5); `session-pinned-dispatch.md` was already updated same-commit (abb745673).
Wrapup complete.

**Doc-evolve audit verdict: clean.** Tasks 0894/0895's surface was already synced by the same-session wrapup commit `5de7e6ee6` (03 §19 invariants + composition-contract rule 5). My audit verified all four owners against code with zero new deltas: `docs/00_ADR.md` ADR-121 consistent (no reversal, decision-level text stands), `docs/03_ARCHITECTURE.md` §19 matches implementation (pins, once-per-run re-resolve, role defaults, capability gate, trace fields), `docs/04_DESIGN.md` index pointer current, and `docs/design/session-pinned-dispatch.md` §4 verified true against verify evidence — including the E6 claim (run-id join, `exactness: 'exact', mechanism: 'supplied'`, agent-run.ts:470 → agent-service.ts:1740). Detection commands: `rg` of YAMLs/code vs docs, frontmatter + `git log` recency. No task/feature corpus writes.

**Artifact written:** `.spur/run/7312879d-5288-4538-bbad-286c23f67cee-wrapup-learnings.md`

# Working learnings — B7 run-scoped executor session pins (tasks 0894, 0895)

Scope: feature B7 (ADR-121 / docs/design/session-pinned-dispatch.md §4), batch run 7312879d. Extracted from task records 0894/0895 (docs/tasks5/), commit abb745673, and the doc-evolve wrapup audit.

## 2026-09-18

### 0894 — run-scoped executor pins, per-role session slots, stage session policy

Conventions

- The run var store is the pin store: `__executor.<role>` (JSON `{name, agent, model, tier, capabilities}`), `__session.<role>.{dir,id}`, written once by the pipeline's `precheck` (task-pipeline) / `start` (idea-pipeline) `doctor.probe` step via `roles:` map + `setVars`. No new persistence layer — run vars already survive pauses/resumes and are visible in `workflow trace`.
- Role-scoped state keeps a legacy fallback: `roleValid ? '__session.<role>.dir' : '__agentSessionDir'` — undeclared callers still get global-var behavior instead of breaking.
- Workflow YAML edits go to `config/workflows/*.yaml` (SSOT), then `bun run --filter @gobing-ai/spur build:bundle` regenerates `apps/cli/config/workflows/*`; verify bundle identity after every YAML change.
- Stage policy is declared, not inferred: `session: reuse | fresh` option on `agent.run`; default is `coder → reuse`, every other role `fresh`; `spur workflow validate` rejects other values.

Errors fixed

- P0 wiring gap: roles-mode `doctor.probe` had no `agentService` injected (`builtins.ts`), so the one-time resolution at precheck couldn't resolve roles at all. Fix: thread `agentService` through `DoctorProbeActionRunner` registration + a seam test (`agent-service.test.ts:1931-1942`, pinResolved=true skips the doctor walk). Lesson: a new constructor dependency on an action runner needs a `builtins.ts` wiring change AND a test that fails on the missing injection — stub-based tests alone pass with the broken wiring.
- Doctor-per-stage cost removed: after precheck pins, the per-stage path performs zero doctor/detection calls (asserted by a test that fails on any doctor invocation after precheck, `session-pinned-dispatch.test.ts:475-516`, `calls).toHaveLength(1)`).

Patterns

- Once-per-run semantics = run-var latch flag: `__executorNoResumeWarned` gates the single `workflow.executor-no-resume` event (0894 R5); the same pattern returned as `__executorReresolved.<role>` in 0895. Cheap, visible in trace, survives stage boundaries.
- Capability gate before affinity: `supportsResumeById: false` ⇒ no `--resume`/`--session-id` flag emitted, result records `session: 'fresh'`, `freshSession: true` remains the action-level hard guarantee; a resume-only step (`continue: true`, no input) against such a record fails pre-spawn as the ADR-118 `requiresCapabilities` violation.

Gotchas

- `sessionSource: declared | default` is recorded in trace (R4) so an explicit reviewer `session: reuse` is auditable — don't collapse the two sources.
- Task record process miss: the implement step never wrote `## Solution` (plan step 6), so the change-map was auto-generated at verify. `spur task update <wbs> --section Solution --from-file` should run inside the implement step, not be left to the verifier.

### 0895 — pin invalidation, per-stage trace columns, exact E6 mapping

Conventions

- Pin invalidation is a read of the same loader the drain invalidates (`executorAvailability` → `reloadAgentConfig`), not an event subscription — one cheap pin check per stage beats event plumbing.
- New agent.run result fields must be added to `TRACE_RESULT_FIELDS` (`workflow-service.ts:2402-2412`) to surface in `spur workflow trace <run> --json`; the copy loop projects them into timeline events and the CLI table renders all result fields as k=v. Adding a result field without the TRACE list silently hides it from trace.

Errors fixed

- Mid-run executor disable left stages dispatching on a stale pin. Fix: pre-spawn availability check → `resolveRoleFresh` live-roster walk → fresh pin + `__executorReresolved.<role>` marker persisted via setVars; the stage is forced fresh (`pinReresolved !== undefined` ⇒ freshSession) even if it declared `session: reuse`; trace records the hop with owner/reason.
- Second disable now fails loudly (ADR-118-cited) instead of silently hunting — the re-resolve ladder is once per run per role by design.

Patterns

- Exact E6 run→session mapping via identity, not heuristic: `flags['run-id'] = context.runId` (never let agent-service mint a fresh UUID when a run id is supplied) + `flags.sessionId = storedSessionId` ⇒ run-session-observer writes `exactness: 'exact', mechanism: 'supplied'`; one observer per dispatch = one mapped row per resumed stage.
- `sessionId` is omitted (not falsified) on a stage with no session id yet; resumed stages always carry the accepted id.

Gotchas

- Naming drift between task tokens and code is acceptable only when consistent end-to-end: design/task token `pin-reresolved` is implemented as `pinReresolved` (cosmetic, noted in verify evidence, not a gap).
- Compose-check scope: when a reviewer brief scopes exact-row writer behavior as pre-existing covered behavior (`run-session-observer.test.ts:149-161`), the new-task tests only assert the join inputs (`run-id`/`sessionId`) — don't duplicate the writer's own tests.

### doc-evolve wrapup audit (this run)

- Drift audit clean across the four owners; checks: `rg` of workflow YAMLs + `agent-run.ts`/`agent-service.ts`/`observability.ts` vs docs; frontmatter/`updated_at` vs `git log -1`.
- `docs/03_ARCHITECTURE.md` §19 and `docs/design/workflow-composition-contract.md` rule 5 were repaired in the same-session wrapup commit 5de7e6ee6 (satellite §8 T3 obligations: resolve-once + ownership + session-policy invariants land in 03 only when B6/B7 ship, not at design time).
- `docs/00_ADR.md` ADR-121 needed no edit — shipped implementation matches the decision text (no reversal); implementation receipts belong in tasks, not the ADR.
- `docs/04_DESIGN.md` index pointer unchanged and correct — a satellite edit with an unchanged index pointer is synchronized (constitution §5).
- Satellite §4's E6 claim ("exact mapping by construction for resumed stages") verified true against R3 evidence: join inputs are the workflow run id + accepted session id (`exactness: 'exact', mechanism: 'supplied'`).
Wrapup complete. Drift report: **zero findings** across all four targets — detection commands (`rg` for `__executor`/`pin-reresolved`/`session` option/trace fields vs. `agent-run.ts`/`observability.ts`; frontmatter `updated_at` vs. `git log`; 04 index pointer check) confirm the T3 repairs already landed in wrapup commit `5de7e6ee6` (03 §19 invariants 6–7 + workflow-composition-contract rule 5), ADR-121 is consistent with shipped behavior (no reversal), 04's unchanged index pointer is synchronized per §5. No repairs needed; no task/feature corpus written. Learnings artifact written to `.spur/run/8bd5eb1e-c472-440f-8a3e-7ea7b4e8b4b3-wrapup-learnings.md`.

# Working Learnings — B7 run-scoped executor pins (tasks 0894, 0895)

## 2026-09-18

### Task 0894 — run-scoped executor pins, per-role session slots, stage session policy

- Conventions — Run vars are the pin store; do not invent a new one. `__executor.<role> = { name, agent, model, tier, capabilities }` and `__session.<role>.{dir,id}` survive pause/resume and are already visible in `workflow trace`; a dedicated store would duplicate that. Role-keyed slots (`__session.<role>`) replace the global `__agentSessionDir`/`__agentSessionId` pair.
- Conventions — Stage isolation is a declared policy, never inferred: `session: reuse | fresh` is an optional `agent.run` stage option; defaults are role-based (coder → `reuse`, reviewer/planner/scribe → `fresh`); `spur workflow validate` rejects any other value; trace records the declaration source (`sessionSource: 'declared' | 'default'`, `agent-run.ts:244`) so an explicit reviewer `reuse` is distinguishable from a default.
- Patterns — Capability-gated degradation: when the runner record says `supportsResumeById: false`, every stage dispatches fresh (no resume flags emitted), the result records `session: 'fresh'`, and exactly one `executor-no-resume` warning is emitted per run via a latch (`noResumeNotYetWarned` + `__executorNoResumeWarned` run var), not one per stage. ADR-047 precedence is preserved: an explicit role pin never emits a global continue.
- Patterns — Enforce "no per-stage resolution" with a test, not a comment: R1 is asserted by a test that fails on any doctor invocation after precheck (`session-pinned-dispatch.test.ts:475-516` asserts the resolver `toHaveLength(1)`; `agent-service.test.ts:1931-1942` asserts `pinResolved=true` skips the doctor walk). `agentService` is threaded through `builtins.ts` so `doctor.probe` resolves roles at precheck with an injectable stub.
- Gotchas — Workflow YAML SSOT is `config/workflows/`; after editing `task-pipeline.yaml` / `idea-pipeline.yaml` you must run `bun run --filter @gobing-ai/spur build:bundle` and verify the regenerated `apps/cli/config/workflows/*` are identical (R6 evidence did exactly this).
- Verification — `bun run spur-check` exit 0 (8536 tests / 484 files, verdict-artifact PASS).

### Task 0895 — pin invalidation, trace columns, exact E6 mapping

- Patterns — Pin invalidation is a read, not a subscription: one pre-spawn availability read through the same loader the B6 drain cache-invalidates (`agent-run.ts:259-263` → `executorAvailability` → `reloadAgentConfig`). No event plumbing; the per-stage cost is a cached config re-read.
- Error-handling convention — Re-resolve a stale pin exactly once per run per role; a second mid-run disable means the ladder is exhausted for that tier and the stage fails loudly with the ADR-118 outcome (`agent-run.ts:266-274`), never hunts further. The re-resolve writes a fresh pin + marker via setVars (`agent-run.ts:1094-1104`) and forces the stage fresh (`pinReresolved !== undefined`, `agent-run.ts:323`).
- Conventions — Token naming: the task/design token `pin-reresolved` is implemented as camelCase `pinReresolved` consistently from action result through trace projection; treat kebab design tokens as camel in code (cosmetic, but pick one and stay consistent end to end).
- Patterns — New trace result fields need the full chain, or they silently don't surface: action result → `TRACE_RESULT_FIELDS` (`workflow-service.ts:2402-2412`) → `projectActionTraceResult` copy loop (`:2499-2504`) → timeline event `result` (`:1531,1551`) → CLI JSON envelope (`workflow.ts:1384-1387`) + k=v table render (`:1557-1620`). Adding the field to the action result alone is not enough. `executor`, `sessionId`, `session: reused|fresh` were added through all five hops.
- Gotchas — Omit, never falsify, absent data: `sessionId` is omitted on a stage that has no session id yet; resumed stages always carry the id the agent actually accepted.
- Patterns — Exact E6 run→session mapping by construction: dispatch passes `flags['run-id'] = context.runId` (join on the workflow run id, never a minted one) plus `flags.sessionId = storedSessionId` (`agent-run.ts:468-477`); a supplied id skips watermark observation and the observer writes `exactness: 'exact', mechanism: 'supplied'` (`run-session-observer.ts:136-161`). One observer per dispatch ⇒ one mapped row; no heuristic matching anywhere.
- Verification — `bun run spur-check` exit 0 (8540 tests / 484 files); mid-run disable paths covered at `agent-run.test.ts:3143-3193` (re-resolve once + second-disable loud failure), trace fields at `:3143-3219` and CLI `workflow.test.ts:3039-3073`.

### Wrapup / docs (both tasks)

- T3 sync executed via wrapup commit `5de7e6ee6`: `03_ARCHITECTURE` §19 gained the resolve-once / ownership / session-policy invariants (new invariants 6–7) and `docs/design/workflow-composition-contract.md` rule 5 documents the `session: reuse | fresh` option; `00_ADR` ADR-121 was audited consistent (no reversal ⇒ no superseding decision needed); `04_DESIGN` index pointer unchanged is synchronized per constitution §5 (an unchanged pointer is not drift).
- Gotcha — `docs/design/*` satellite frontmatter is not uniform: `executor-availability.md` carries YAML frontmatter, `session-pinned-dispatch.md` and `workflow-composition-contract.md` do not. Constitution §4.3 governs key docs (00–05, 99, AGENTS) only; satellites have no enforced frontmatter contract — don't "fix" this unsolicited.
- Drift-audit method that worked: diff doc claims against code mechanically first (`rg` for `__executor`, `pin-reresolved`, `session` option validation, trace fields in `observability.ts`/`agent-run.ts`), then judge. Zero-finding conclusions must cite the commands that produced zero.
Wrapup complete. Drift report (§7 shape), then the learnings capture at `.spur/run/239b58c6-f783-4a46-8e8e-2987f2888380-wrapup-learnings.md`.

**Findings — 1 doc repaired**

| Doc | Code/reality says | Doc said | Authority | Repair |
| --- | --- | --- | --- | --- |
| `docs/04_DESIGN.md:64` | `fleet-config-declaration.md` now owns G66 member-session modes/observability (0897) | Index row: "Fleet declaration in spur config — `agent.fleet` (feature G65, accepted)" | T9 (indexed facts changed → update index) | Row label now "(G65, G66) … member session modes/observability" |
| `docs/04_DESIGN.md` frontmatter | Content last changed 09-18; this edit 09-18 | `version 1.77.0`, `updated_at: 2026-09-17` | §4.3 | `1.78.0` / `2026-09-18` |

**Verified clean — no edit owed** (detection commands returned zero delta):

- `docs/00_ADR.md` — G66 already retained via the session-pinned ADR detail line (`00:1873`); no T1-eligible new decision (member-session persistence was design-approved in `session-pinned-dispatch.md` §6, 2026-09-17).
- `docs/03_ARCHITECTURE.md` — no contradictory loop/session claims; `ts-ai-runner ≥0.4.57` floor survives the 0.4.69 bump; mechanism correctly owned by the satellite, not duplicated (§6.4).
- `docs/design/session-pinned-dispatch.md` §6 — matches shipped code (`MAX_CONSECUTIVE_FAILED_DRAINS=3` at `agent.ts:992`, mode precedence at `agent.ts:1065-1078`, reset reasons, snapshot exposure).
- `docs/design/fleet-config-declaration.md` — updated in 0897's own commit (T3 satisfied).

**Out-of-scope note (not committed):** `spur agent status` has no row in 04/cli-contracts — pre-existing gap predating G66; its session fields are documented in the satellite. File it when the agent CLI surface is next touched. No ADR/corpus writes performed, per scope.

# Working Learnings — G66 wrapup (0896, 0897, 0900)

Grouped by date and task WBS. Source: task records at `docs/tasks5/` (0896/0897/0900), git
commits `70d2da96f`, `36d18e536`, `b11e20c86`, `87df2645c`, and the doc-evolve wrapup audit of
this run (2026-09-18 PST).

## 2026-09-18

### 0896 — Persistent fleet member sessions in `spur agent loop`

Conventions

- Session continuity is an **agent-memory property; delivery state stays in the DB**. Settled
  inbox rows are never redelivered after a resume or reset (0831/0834 invariants unchanged,
  regression-tested). Any future session work must preserve this split.
- Mode selection reads the **executor capability record** (`supportsPersistentStdin` →
  `persistent`, else `supportsResumeById` → `resume`, else `one-shot`) so the loop has no
  per-agent branches (`apps/cli/src/commands/agent.ts:1060-1079`).
- Deliberate resets write reason-named ledger rows (`fleet.member-session-reset`, reasons
  `restart` | `operator` | `failed-drains`) via `packages/domain/src/dao/member-session.ts`;
  `MAX_CONSECUTIVE_FAILED_DRAINS = 3` is a constant, not config — the design gives no reason to
  vary it.
- Reuse before create: `TeamAgentProcess` (already in the runner, already imported by the
  coordination service) backs persistent mode through the shared `buildAgentCommand` seam; no
  new process wrapper.

Errors fixed

- **Attempt-2 blocker (P2): runner shims emitted one-shot print argv**, contradicting the
  persistent-dispatch premise. Fixed by overlaying runner 0.4.68: claude
  `-p --input-format stream-json`, pi/omp `--mode rpc`, per-shim `persistentStdinProtocol.frame`,
  plus a selector-authoritative argv gate (`selectsPersistentStdinDispatch`) and an honest
  degrade warning (`member-persistent-stdin-unwired`, one per member lifetime).
- **Tests verified stubs, not the real path** (review finding). Closed with an omp end-to-end
  that drives the real resolver + builder + real shim framer, and an 0831 send-failure
  redelivery regression in `agent-team.test.ts`.

Patterns

- Test seam `AgentLoopRuntime.memberProcessFactory` (`agent.ts:1036`) keeps the 8-scenario
  member-session suite (`agent-loop-member-session.test.ts`) stub-runner deterministic.
- Multi-drain test sequencing needs a **FIFO hold/gate on the mock run**: a drain claims the
  whole inbox and the exit-row wake races the test's enqueues — gate before asserting.
- "A successful `send()` IS delivery acceptance" (0831) — no extra ack plumbing.

Gotchas

- Persistent process starts **lazily at the first drained prompt**, not loop start (avoids idle
  agent processes for members that never drain). Accepted, documented deviation in the task
  Solution.
- Accepted ceiling: exit-vs-send microtask race (send into a dying process succeeds) is bounded
  by the 3-strike reset, not solved.
- One-shot agents warn once per member (loop-process) lifetime, not per drain.

### 0897 — Session mode/id across fleet surfaces

Conventions

- Observability rides **existing read surfaces, no new endpoint** (ADR-057: durable artifacts,
  no terminal scraping): `FleetService.resolve()` joins the newest session row per member so
  `GET /api/project/fleet`, `GET /api/processes`, `spur agent status`, and
  `spur agent list --specs` all carry `session: { mode, id? }`; members that never ran carry no
  session field.
- T3 done in-commit: `docs/design/fleet-config-declaration.md` gained the member-sessions
  section (modes, reset rows, observability) in the same commit as the surface code;
  `docs/help/cmd_agent.md` updated with it. Contracts live in `packages/contracts/src/fleet.ts`;
  raw-baseline + json-envelope inventory tests bumped together.
- CLI renders mode + a shortened (8-char) id in human output; the full object only under
  `--json`. Board roster shows the mode as read-only text.

Gotchas

- Changing snapshot payloads touches the shared `json-raw-baseline.json` and the envelope
  inventory test — update both in the same commit or `spur-check` fails downstream.
- 0896 review deferred refactors (extract ~170-line member-session block from `agent.ts`,
  document `resolveMemberSessionMode`) land as doc/JSDoc passes in 0897, not as mid-feature
  rewrites.

### 0900 — test-cf environment fix (workerd/miniflare, macOS 26.5)

Errors fixed

- `test-cf` segfaulted under miniflare 4.20260526.0 / old workerd on macOS 26.5. **Reproduced on
  a clean base (`eae5c7ac6`) before blaming 0897's change** — proving it pre-existing unlocked
  the env-fix path. Fix: bump workerd/miniflare, unify all `@gobing-ai/ts-*` catalog deps on
  ^0.4.69 (`b11e20c86`, `87df2645c`), then re-verify 0897 R5 to done with a PASS verdict.

Gotchas

- Environment failures block verify verdicts: split "my change is bad" from "the environment is
  bad" by clean-base reproduction, record the base SHA as evidence.
- Version floors in docs (e.g. `ts-ai-runner ≥0.4.57` in `docs/03_ARCHITECTURE.md`) survive
  catalog bumps — floors, not pins; no doc edit owed for 0.4.69.

## Wrapup audit (doc-evolve, this run)

- Detection before judgment: real CLI surface via `rg '.command(' apps/cli/src/commands/agent.ts`
  vs `docs/04_DESIGN.md`/`cli-contracts.md` rows; satellite §6 claims vs code constants
  (`MAX_CONSECUTIVE_FAILED_DRAINS=3`, mode precedence); `git log -1` per doc for `updated_at`
  plausibility.
- One drift found and repaired, both in `docs/04_DESIGN.md`: index row for
  `fleet-config-declaration.md` still said G65-only although the satellite now owns G66
  member-session modes/observability (T9 — indexed facts changed → update index), and
  frontmatter `updated_at`/version were stale vs the 09-18 content (§4.3 → 1.78.0 / 2026-09-18).
- Verified clean, no edit owed: `docs/00_ADR.md` (G66 already retained via the session-pinned
  ADR detail line; no T1-eligible new decision — member-session persistence was design-approved
  inside `session-pinned-dispatch.md` §6), `docs/03_ARCHITECTURE.md` (no contradictory runtime
  claims; the mechanism is owned by the satellite, which 03 correctly does not duplicate),
  `session-pinned-dispatch.md` §6 (matches shipped code), `fleet-config-declaration.md`
  (updated in 0897's commit).
- Out-of-scope note (not fixed): `spur agent status` has no row in the `docs/04_DESIGN.md`
  command list or `cli-contracts.md` (pre-existing gap that predates G66; its session fields are
  documented in the satellite). Worth a row whenever the agent CLI surface is next touched.
## Wrapup report — task 0901 (WBS from `.spur/run/2e03427c…-wrapup-tasks.json`: `["0901"]`)

**Drift findings & repairs** (constitution §5/§6/§7; committed as `5c4aa5129`):

| Doc | Finding | Repair |
| --- | --- | --- |
| `docs/design/cli-contracts.md`, `workflow-run-log.md`, `workflow-observability.md`, `plugins/sp/skills/spur-cli/references/workflows.md` | Stale vs R1–R6 | **Already repaired on the feature branch** (`5747d5454`, same commit as code per T3). Not duplicated on main — that would conflict at merge. |
| `docs/04_DESIGN.md:158,160` | `continue` index signature missing `[--async] [--no-log]`; anchor slug stale | Signature + slug updated (slug verified against the house slugger: triple-hyphen `--async---no-log---json`). |
| `docs/03_ARCHITECTURE.md` §6.2, §10 | No mechanism statement for the delivered interruption contract; risk row claimed engine gaps "blocked" pause/continue/HITL that 0902 shipped | §6.2 states the engine-owned CAS/resume invariant (ADR-122 pointer); risk row rewritten to "recovery drifting from engine contract" with upstream-first mitigation. |
| `docs/00_ADR.md` | Cross-module recovery-ownership decision (R2) unrecorded | **ADR-122** added (Accepted, 2026-09-19): recovery is the engine's contract; Spur claims resume at its own boundary; headless never invents gate answers. Frontmatter `00`→1.48.0, `03`→1.50.0, `04`→1.79.0, all `updated_at: 2026-09-19`. |

No task/feature corpus written. Verification: all ADR claims cross-checked against the feature-branch code (`workflow-service.ts:888,1140`, `resumeOwner`, `WorkflowResumeError`) and the task record; anchor slug validated programmatically against the known-good existing anchor.

**Notes:** (1) The feature branch `feat/0901-harden-workflow-engine` (code + satellites) is **not yet merged into main** — my `00/03/04` edits don't conflict with it. (2) A second writer is active in this tree (`AGENTS.md`, `package.json`, `plugins/sp/script-contract-check` files, 2 untracked scripts) — left unstaged and uncommitted.

Learnings captured to `.spur/run/2e03427c-1e94-495e-a009-e3a37dc42319-wrapup-learnings.md`:

## 2026-09-19 · task 0901 — Harden workflow engine: shell-output persistence, async continue, terminal-id guard (feature D3; prerequisite 0902)

### Conventions

- Upstream-first for engine contracts: design and release the contract in ts-libs (`@gobing-ai/ts-dual-workflow-engine` 0.5.0, upstream ADR-025) before freezing the consuming task's spec. Spur integrates at existing seams only — adapter pass-through of `claimRunOwnership`/`interruptRun`, `resumeOwner` at the driver — never node_modules patches, no spur-side recovery FSM, no status surgery.
- Idempotency refusals are layered: CLI pre-flight check plus an engine collision backstop; never depend on one layer alone (0901 R1).
- `--yes` means "skip the CLI confirm", never "answer a HITL gate". Headless `continue` without explicit `--answer` exits 2; shipped as a BREAKING CHANGE footer in the conventional commit (0901 R3).
- Persisted process output ordering: redact secrets FIRST, then bound to a utf8-safe 64 KiB tail with truncation flags — bounding before redaction can keep exactly the tail that contains the secret (0901 R5).
- Claim-then-report: `--async` continue detaches a worker and reports `started`/`failed` only after the worker actually claims the run — never optimistically (0901 R4).
- Doc layering per constitution §5: mechanism invariant → `03` § + ADR; command surface → `04` index row + design satellite; the spur-cli facade reference (`plugins/sp/skills/spur-cli/references/*.md`) and `docs/help/` are part of the same-commit surface sync set as the code (T3).
- `04` anchor slugs use triple hyphens between adjacent `[--flag]` tokens (`--json---no-schema`, `--yes---answer`); derive new anchors by transforming the existing anchor string, not from memory — a hand-written double-hyphen variant was wrong and caught by slugifier verification.

### Patterns (testing)

- Interruption/resume contracts need a real worker subprocess + migrated SQLite + action sentinel files; a mocked `continuePaused` cannot prove at-least-once re-execution or ghost-owner CAS races. Must hold for both workflow dialects.
- Sentinel files prove durable-state-before-side-effect ordering for at-least-once semantics.

### Errors fixed (found in kk dogfood 091825)

- Run id silently reused a live run → duplicate-id refusal at CLI and service layers.
- Headless resume persisted a default `no` answer without an operator decision → admission policy: exit 2 without `--answer`.
- `clean` marked stale `running`/`pending` runs `failed` (wedged terminal) → sweep to `interrupted` (rerun-resumable), never `failed`.

### Gotchas

- Ghost owner: `interruptRun` preserves the stale owner row; a concurrent continue must lose the CAS claim with `WorkflowResumeError` — never blind-retry.
- A pre-existing paused row is not startup acknowledgement: record PID at the actual resume mutation, clear only the matching owner's PID, never overwrite terminal cancellation with `paused`.
- Comments are not evidence: the nohup launcher comment claimed process-group leadership but its code never established setsid — real subprocess tests must prove descendant cancellation.
- No new drizzle migration for engine-side schema changes: the engine adapter runs guarded `WORKFLOW_ENGINE_MIGRATIONS_SQL` ALTERs at `ensureSchema` for pre-0.5.0 databases.
- utf8-safe byte bounds: never split multibyte characters when tail-bounding persisted output.

### Process

- Blocked-on-upstream tasks: register the prerequisite as a real dependency (0902), then re-freeze requirement/design/AC against the DELIVERED contract after it ships — never implement against a draft.
- Wrapup doc split that avoids merge conflicts: design satellites + facade reference + help ride the feature branch in the same commit as code; the ADR (cross-module invariant), `03` mechanism text, and `04` index land on main at wrapup — keep the two sets disjoint.
- One writer per working tree is real: a second writer appeared in main mid-wrapup (`AGENTS.md`, `package.json`, `plugins/sp/scripts/script-contract-check.ts` + test, untracked rule/script files). Foreign changes were left unstaged; only the three wrapup docs files were committed (`5c4aa5129`).
# Working Learnings — runall-i31-20260919-180944 wrapup

## 2026-09-20 — WBS 0903 (Audit post-delivery CLI-plugin-workflow contract adoption)

### Conventions
- Evidence provenance convention: capture all live evidence with the source-local CLI (`bun apps/cli/src/index.ts … --json`), never bare `spur` — bare runs resolve the published `registered` workflow layer which shadows the checkout copy (`~/node_modules/@gobing-ai/spur/config/workflows`, published 0.3.90) over `shared` (A7/F7 dual-copy shadowing).
- Research-artifact shape that survived review: one contract matrix (source path:line + asserted shape + live behavior + evidence command + confidence), one disposition list, one owner register — reuse existing owners (I7, B1, B3, I4, D62, P, E6); never open a parallel backlog subsystem.
- Disposition vocabulary discipline: confirmed mismatch / stale guidance / adoption gap / hypothesis — a hypothesis is never reported as a bug (AC2).

### Errors fixed
- Round-1 defect: A4/H1 misdescribed the `agent doctor --json` availability schema. Fixed by re-verifying against a fresh capture field-for-field: 16 rows, every row carries `availability{disabled,owner,since,reason}`, exactly 6 disabled rows with `owner:"operator"`, `since`/`reason` null on all, top-level `usage` null, B8 `capabilities`+`verifiedAgainst` present.
- Four stale line anchors re-pointed after review; a second pass found two more in A3 (`session-pinned-dispatch.md` usage producer is §3.4 at :57-69, not :113-118; `agent.md` usage row is :29, not :26).
- Dangling label "H2" referenced twice but defined nowhere — every referenced label must resolve.

### Patterns
- Runtime receipt/error vocabulary (wait-family `occupant_gone/run_replaced/wait_stalled/timeout`, `selector_unmatched/selector_ambiguous`; message hold reasons with `outcome-unknown` never auto-released) verified flag-level; runtime semantics need `spur serve` + a live occupant — declared as a named gap instead of guessed (G1/G4/G65).
- Session-policy adoption checkable mechanically: precheck `doctor.probe` pins `__executor.<role>`; implement/fix = `role: coder` + `session: reuse` + `requireDiff` + `requiresCapabilities`; review/verify = `role: reviewer` + fresh pins (`task-pipeline.yaml:199-213, 229-241, 423-442, 494-505`).

### Gotchas
- Line anchors rot within a single session even when the claim stays true — re-verify every path:line citation against the file before publishing.
- Installed `~/.agents/skills/sp-*` adapters (83 dirs) strip `role:` frontmatter from every SKILL.md; roles actually resolve from `config` (scan roots `plugins/sp/commands` + `.claude/commands`) — installed-copy impact unproven (F4 → B3+I4), no parallel owner.
- `mtime` comparisons: file vs directory mtime differ (17:28 file vs 17:38 dir) — name which one you cite.
- doctor provenance `since`/`reason` stay null until a real availability event or usage snapshot exists; a missing snapshot (`usage: null`) is operator data, not a code bug (F6) — scheduled capture is run-once by design.
- Status/evidence questions (D62 `active` while all children `done`) are recorded as questions — never auto-closed, no status touched by research.
- Open decisions stay open: public-surface compatibility tolerance (U1), who owns code-side help-text-vs-behavior drift (U2) — plugin parity harnesses do not see CLI help strings.

## 2026-09-20 — WBS 0904 (Validate usage-to-availability decisions with sanitized fixtures)

### Conventions
- Hermetic sandbox pattern for provider/config-adjacent validation: own project dir + own SQLite DB + `SPUR_SKIP_GLOBAL_CONFIG=true`; pin snapshot path with `SPUR_AGENT_USAGE_SNAPSHOT`; freeze fixture schema and redaction rules BEFORE reading any live provider output.
- Sanitization rules that passed security review: no auth material; error entries carry labeled fixture text only; live codexbar output quoted only as provider + `usedPercent` + `updatedAt` (stderr/diagnostic bodies unquoted).
- Reuse the real producer/consumer against fixtures (`agent-usage-producer.ts` loop, `agent-quota-updates.ts` drain) instead of building a parallel mock classifier.
- Read-only proof discipline: `agent usage --dry-run` writes nothing (`snapshotPath: null`, `drain: null`, no `~/.config/spur/agent-usage.json`); `agent doctor --json` writes only the gitignored `.spur/run/` cache — state these verifications explicitly.

### Errors fixed
- The observed `codex-astra` would-apply-vs-blocked mismatch explained deterministically: producer `needsRow` checks operator ownership only in the disable direction (`agent-usage-producer.ts:331-333`); the drain blocks both directions (`agent-quota-updates.ts:302-315`, `skippedOperatorOwned`); the pre-drain `changes[]` label is never reconciled — recovery-direction previews over-promise while protection itself works exactly as specified.
- Review-caught P3s fixed: one mis-transcribed latency timestamp (113.43 s claimed vs its own 92 s window), two stale anchors (`NodeProcessExecutor()` construction at :30-35 not :35-41; codexbar entry shape at :41-68 not :69-89), one wrong mechanism clause ("slashless model never prefix-matches" — it does when the model value equals a provider slug via the same branch).

### Patterns
- Provider→executor mapping is conservative and case-insensitive: agent equality first, then `model.split('/')[0].toLowerCase()` prefix; drain-time executor lookup stays case-sensitive; unmapped providers are listed, never guessed.
- Availability outcome correctness vs preview honesty are separable claims — report each separately (outcome correct in every exercised case; only the preview label lies in the recovery direction).
- R4 categories for apply runs: eligible (applied) / protected (`skippedOperatorOwned`) / unchanged (idempotent re-write absorbed into `applied`) / unresolved (`skippedUnknownExecutor`, `failed`/`deferred`).

### Gotchas
- No timeout is armed anywhere in the usage chain: `CodexbarUsageSource` constructs `new NodeProcessExecutor()` with no config, so `resolveDeadline(undefined, undefined)` arms no deadline — a hung codexbar hangs `agent usage` indefinitely; ~113 s all-provider captures make that expensive. The executor already supports deadlines; the source just never passes one.
- Producer has no staleness gate: a 72 h-old `updatedAt` still disables an executor and the stale timestamp seeds `since` (`since: row.observed_at`, `agent-quota-updates.ts:331`); doctor's 6 h staleness is snapshot-display-only.
- A no-usage (all-null windows) provider can become an executor's alphabetically-first `driver` and render misleading "headroom" reason text for a provider with no windows; the availability outcome was still correct.
- `AgentQuotaDrainSummary` counts idempotent re-writes as `applied` — updater result `unchanged` has no separate counter (reporting-honesty nuance).
- Write-boundary subtlety: the consumer always requests `layer: 'global'` but the updater re-selects the declaring layer (project fragment wins) — on a machine where every executor is declared globally, a real (non-dry) quota run writes `~/.config/spur/config.yaml` machine-wide. First updater write normalizes YAML indentation (comments/order otherwise preserved).
- Per-provider timings are structurally unknowable (one buffered spawn covers all providers; the capture shape carries no per-provider error timestamps) — record unknown as unknown rather than estimating (AC4).
- A `/tmp` fixture harness that is not retained/committed leaves "reproduced deterministically" resting on recorded output only — link or commit the harness if reproduction matters.
- H2 (`## A.`) sub-headings above the task section level are parser-safe (`MarkdownDocument` splits only at the domain level; `--section` round-trips intact) but off corpus convention — prefer `####`.

Done. Drift report (§7, scoped to 00/03/04 + design/*): 8 checks run, 1 finding, repaired.

**Finding (T3, fixed):** `spur builder bump-ver` gained a plugin-install-smoke refusal gate (3b53e064f, `release-ops.ts:135-156`) after the last satellite sync — undocumented. Repaired in the owning satellite `docs/design/cli-contracts.md` (abort-conditions paragraph). 04 index row untouched per §4.5 (pointer/title/state unchanged).

**Zero-finding checks (commands backing them):** 04↔`docs/design/` set equality via `comm` of link targets vs disk (68/68 both ways); ADR register `rg '^## ADR-'` (000–122 contiguous, no dupes); frontmatter contract-verify 00/03/04 vs constitution §4.1/§4.3 (owns/authority/edit_rules all match); 03 recovery prose + cli-contracts recovery/continue sections vs merged 0901 code (`workflow-service.ts:1140`, `workflow.ts:1067` exit 2, sweep-to-interrupted, redacted 64 KiB tails — all in sync); post-sync commits `git show --stat` on d8ff752b2/7b957ddaa (plans/features/tasks/memory layers only — no T1/T3 obligation on scoped docs). Out-of-scope 0903 findings (stale help string, wayfinder recipe, plugin prose) stay notes — already owner-routed to backlog I7; not repaired here.

No task/feature corpus writes. Artifact written to `.spur/run/4630aaa2-4589-4b42-843f-8c19b2546a46-wrapup-learnings.md`.

# Wrapup learnings — run 4630aaa2 (feature I31, tasks 0903/0904)

## 2026-09-20 (UTC, task-record dates)

### Task 0903 — Audit post-delivery CLI-plugin-workflow contract adoption (wayfinder:research, done)

Conventions

- Evidence provenance convention: capture live evidence with the source-local CLI (`bun apps/cli/src/index.ts … --json`) in the worktree, never bare `spur` for evidence — bare `spur` resolves to the registered published package (0.3.90), whose `config/workflows` layer shadows the checkout.
- Audit pattern that held: a contract matrix per surface — source assertion vs live behavior vs evidence command vs confidence — makes drift findings reproducible instead of narrative.
- Role-routing SSOT scans only `plugins/sp/commands` + `.claude/commands` (`slash-commands-service.ts:161-188`); installed `~/.agents/skills` adapters are NOT scanned for roles.

Patterns

- Design satellites can carry same-commit prose obligations (e.g. B7 session-policy paragraph owed to `cross-cutting.md` per `session-pinned-dispatch.md §8`); grep the obligation, not the feature, to find adoption gaps — code shipped, prose lags silently (F3).
- Findings routed with owner candidates + smallest slice named (F1 → backlog I7; F4 → B3+I4) keeps an audit actionable without scope creep.

Gotchas

- Dual-copy workflow shadowing: 9 definitions resolve from BOTH `registered` and `shared` layers, 0 project overrides — editing checkout `config/workflows/` does not affect bare-`spur` runs until the registered copy updates (ADR-113 layering; F7).
- Stale help string vs behavior: `agent run --agent` help says "host-session-only; errors on headless" while code substitutes + warns once (`agent-service.ts:1766-1778` vs `commands/agent.ts:290`) — help strings need parity assertions, they rot independently of behavior (F2).
- Stale recipe in skill corpus: wayfinder SKILL.md still documents `feature update --section tags --from-file`; live surface is `--field/--value` + closed-world `--section` set (F1) — already owned by backlog I7, do not re-fix ad hoc.
- Installed superskill adapters strip `role:` frontmatter and lag source by mtime (stale-by-date, semantically equal on diff); no audited consumer reads roles from `~/.agents/skills`, so impact unproven — hypothesis, not bug (F4).
- Partial provenance is expected, not a bug: doctor `--json` rows carry `availability{owner,since,reason}` but `since`/`reason` render null and `usage` null on a machine with no snapshot/availability event (H1 → routed to 0904, which confirmed it).

### Task 0904 — Validate usage-to-availability decisions with sanitized fixtures (wayfinder:research, done)

Conventions

- Hermetic validation pattern: `/tmp` sandbox with own project dir + own SQLite + `SPUR_SKIP_GLOBAL_CONFIG=true`; freeze redaction rules BEFORE reading any live provider output; no auth material in fixtures; error entries carry labeled fixture text only; live codexbar quoted only as provider + `usedPercent` + `updatedAt`.
- Dry-run write-nothing must be proven, not assumed: check no `~/.config/spur/agent-usage.json` appears, `snapshotPath: null`, `drain: null`, and diff fixture YAML before/after apply.
- Fixture rows should map 1:1 to decision categories (exhausted / no-usage / headroom / error / stale / unmapped / ghost / operator-owned / case-variant prefix) and run against the REAL producer/consumer (`agent-usage-producer.ts`, `agent-quota-updates.ts`), never a mock — that is what made the preview-vs-drain mismatch reproducible.

Gotchas (validated against live code, none fixed — investigation-only task)

- Preview honesty is asymmetric: producer `changes[]` is computed before the drain and consults operator ownership only in the disable direction — recovery-direction dry-run predicts "would-apply enabled" for an operator-owned disable, the drain blocks it (`skippedOperatorOwned`, `agent-quota-updates.ts:302-315`) and the row still reads `applied`. Protection works; the preview over-promises (§C, ranked follow-up, nothing implemented).
- No producer-side staleness gate: a 72 h-old `updatedAt` still disables an executor and the stale timestamp propagates into the written `since` (`agent-quota-updates.ts:327-331`); staleness is enforced only doctor-side (6 h, display-only, `agent-service.ts:2634`).
- No timeout owner in the usage chain: `CodexbarUsageSource` passes no timeout (`agent-usage-source.ts:35-41`), `resolveDeadline(undefined, undefined)` arms none — a hung codexbar hangs `agent usage` indefinitely; ~113 s wall for a full 128-provider sweep is normal, not a hang.
- Reporting honesty: idempotent re-writes count as `applied: 1` with updater result `unchanged`; `AgentQuotaDrainSummary` has no separate unchanged counter — "applied" absorbs no-ops.
- Quota writes land in the DECLARING layer, not the requested one: consumer asks `layer: 'global'` but the updater re-selects the declaring layer (project fragment wins, `executor-update.ts:89-107`); on this machine every executor is global, so a real (non-dry) quota run would write `~/.config/spur/config.yaml` machine-wide.
- Matching asymmetries are by design: provider equality is case-insensitive on `agent`, model prefix is `split('/')[0].toLowerCase()` (slashless model never prefix-matches), but executor lookup at drain time is case-sensitive (`agent-quota-events.ts:91-97`); `antigravity` provider does not match `agent: antigravity-cli` (equality, not substring).
- Reason-text quirk: an all-null provider sorting alphabetically first becomes the row `driver` and renders "headroom: all usage windows below 100%" for a provider with no windows; the availability outcome was still correct in every exercised case.
- First updater write normalizes YAML indentation (comments/ordering/values otherwise preserved) — don't mistake the reformat for content drift when diffing.
- Per-provider elapsed time is unknowable: one buffered spawn covers all providers and the capture shape carries no per-provider timings — record as unknown, don't estimate.

Testing convention

- Implement-scope verification is targeted probes only (29+28+3 pass across `executor-update` / `agent-quota-updates` / `agent-usage-producer` test files); the full gate belongs to the pipeline's test hop.

## 2026-09-20 — wrapup doc-evolve (this pass, run-scoped)

- Drift audit (§7, scoped to 00/03/04 + design/*): 04↔`docs/design/` set equality clean both ways (68/68); ADR register contiguous ADR-000…122, no dupes; 00/03/04 frontmatter matches constitution §4.1/§4.3; ADR-122 + 03 §6.2 + cli-contracts recovery prose all match merged 0901 code (CAS resume, `paused|interrupted` resumable, sweep to `interrupted`, headless `continue` exit 2 at `workflow.ts:1067`, secret-redacted 64 KiB tails); no missed T1/T3 obligations in post-sync commits.
- One T3 finding repaired: `spur builder bump-ver` now refuses without a passing plugin-install-smoke gate (3b53e064f, `release-ops.ts:135-156`) — documented in the owning satellite `docs/design/cli-contracts.md` bump-ver section; 04 index row unchanged (§4.5: pointer/title/state unchanged → no index edit).
- Out-of-scope notes stay notes: F1/F2/F3 live in `plugins/sp` prose and CLI help strings, already owner-routed by 0903 (I7 etc.) — not repaired here.
## Working learnings — run 7797801e (feature B61, batch 0907–0908)
### 2026-09-20
#### WBS 0907 — usage preview/apply outcomes conservative and truthful
- **Convention:** reported `action` values are delivery semantics, not byte-mutation proof — `would-apply` (dry run), `applied` only when the exact observation this invocation created is post-drain acknowledged without a skip, `no-op` for protected/already-satisfied decisions, `skipped` for superseded/rejected observations, `pending` when delivery is unconfirmed or failed. The drain summary's `applied` counter keeps its delivery-ack meaning.
- **Errors fixed at HEAD:** (1) `action: 'applied'` was claimed unconditionally at plan time before the drain ran; (2) decisions were driven from the full provider mapping — an all-null-window `no-usage` provider could fake a recovery or invent a headroom reason; (3) observations were recorded for operator-owned executors and reported as applied even when the drain acked them as `operator-owned` skips.
- **Pattern (deep extension):** outcome reconciliation pushed to one post-drain boundary (`finalizeOutcomes` in `packages/app/src/services/agent-usage-producer.ts`) reusing the existing DAO row shape instead of re-implementing row queries; result mutation carried on `PendingReconciliation` is acceptable while the producer stays small — promote to return values only if it grows.
- **Pattern (two-layer ownership guard):** operator ownership (including bare `disabled: true` → owner `operator` via the single reader `normalizeExecutorAvailability`) is evaluated before planning (pushes `no-op`, records no observation), and the drain re-checks ownership against the fresh config to protect races.
- **Gotcha:** on shared executors, exhausted-wins merge — only signal-bearing providers (exhausted/headroom) drive decisions; `no-usage` and errored providers stay diagnostic-only so an absent window can neither imply recovery nor hide valid headroom.
- **Test pattern:** hermetic tests use the real loader/writer/DAO with in-memory SQLite, not mocks of the availability pipeline; cost is one extra indexed `getUpdate` per decided executor.
- **Advisories noted, not committed (P4):** summary line "(N change(s))" counts every non-`no-op` action so `skipped`/`pending` inflate the headline; `row === undefined` in `finalizeOutcomes` labels "superseded" though no code path deletes a row.
#### WBS 0908 — Codexbar capture bounded by the existing runtime timeout
- **Pattern (reuse the runtime):** bound the external capture with `@gobing-ai/ts-runtime` `NodeProcessExecutor.run({ timeout })` — the runtime owns process-group termination (SIGTERM → escalate → output settlement); no caller-side second watchdog.
- **Gotcha (check outcome before parsing):** the structured `outcome` must be checked before the exit-code/parsing fallback — an interrupted run (`timeout|cancelled|signal|error`) is unusable even when partial stdout parses; only `outcome: 'exit'` reaches the existing nonzero pass-through, which preserves the "codexbar exits 1 whenever any provider fails" partial-provider behavior.
- **Error-message discipline:** deadline errors name the deadline and explicitly avoid the `install codexbar` hint — that advice belongs to the missing-binary failure only.
- **Test pattern:** disposable Bun child writes valid JSON `[]` then hangs; inject a 2 s deadline, assert `UsageSourceError` contains "deadline" (not "install"), then `kill(pid, 0)` to prove runtime-owned reaping; timeout regression leaves prior state intact.
- **Calibration knob:** `DEFAULT_CAPTURE_TIMEOUT_MS = 180_000` (`apps/cli/src/services/agent-usage-source.ts:21`) is a chosen limit with headroom above the ~113 s all-provider capture measured in I31/0904 — a chosen limit, not a measured percentile or provider SLA.
#### Cross-task conventions
- **T3 in practice:** the owning design satellite (`docs/design/session-pinned-dispatch.md` §3.4) was edited in the same change set as the code, plus contract-parity touches to `docs/design/cli-contracts.md` and the plugin reference `plugins/sp/skills/spur-cli/references/agent.md`.
- **Gates:** focused workspace tests while iterating (`cd packages/app && bun test …`), then `bun run spur-check` per task, `bun run spur-check-feature` once per feature after both tasks, `bun link` in `apps/cli` + `bun run --filter @gobing-ai/spur build:bundle` after CLI source changes.
- **I31 evidence stance:** agent reports identify candidate defects; fixes start from executable regression evidence against current source anchors — sparse historical runs do not authorize redesign.

## 2026-09-21 · task 0911 (DecisionMaker workflow policy, routing, diagnostics)

- **Validator/runtime key parity is a first-class invariant.** The 0911 decision walker read
  `options.choices` while `hitl.select` executes `options.options`, so the bundled example validated
  clean and died at run time, and a genuinely mis-declared choice list escaped validation. Any
  validator that mirrors a runtime action must read the *same* key and the *same* normalization as
  the runner, and must have a wrong-key fixture asserting rejection — otherwise the check is
  vacuous in both directions.
- **A bundled example is only proven by executing it.** `spur workflow validate` checks schema,
  declared vars and decision policy, but not action-option keys or guard reachability. The example's
  `$__hitlAnswer` guard coupling and the `choices`/`options` mismatch were invisible until an
  engine-level test ran the file end to end. Ship one integration test per bundled example.
- **Paused resume delivers the operator answer as `__hitlAnswer`.** `spur workflow continue
  --answer yes` passes only `hitlAnswer` (no `hitlVar`), so pause-state guards must test
  `"$__hitlAnswer"` — a gate that declares its own `var` and guards that var is unreachable from the
  CLI. Stock gates all guard `__hitlAnswer` for exactly this reason.
- **The engine owns `pause: true`, not the action result.** A state that declares `pause` pauses
  even when the DecisionMaker already accepted an answer, which is what makes "a model answer never
  skips pause" structurally true; the regression test proves the run stays `paused` and needs an
  explicit `continuePaused` to finish.
- **Test doubles drift from the runner contract.** `TestProcessExecutor` in
  `packages/app/tests/services/workflow-service.test.ts` compared `test "a" = b` literally, which
  predates `EnvShellGuardRunner` passing workflow vars as env — every env-referencing guard silently
  evaluated false while the real CLI worked. The fake now forwards `env` (via `getEnvVars()`; the
  `env-var-hygiene` pre-check rule forbids `process.env` in tests) and lets the shell evaluate the
  condition.
- **Repo-wide freeze guards are not part of the task-local gate.** `repo-wide-tests/adr-supersession.test.ts`
  inspects the working diff of `docs/00_ADR.md` and only tolerates added lines inside its `amended`
  ADR list. A legitimate dated clarification on a new ADR must be added to that list, and only
  `spur-check-feature` (not `spur-check`) catches the omission.
- **Per-file coverage can fail a run that reports "0 fail".** `bun run test` exits non-zero when any
  file falls under the `bunfig.toml` 90% line threshold while the summary still shows zero failures;
  isolate by diffing the coverage table against the baseline checkout instead of chasing the tests.
- **The quality-gate wrapper needs its pipeline env.** `plugins/sp/scripts/quality-gate.ts` reads
  `wbs`, `qualityGateCmd`, `gateProbeCmd` from the environment; invoked without them it runs an empty
  command, exits 0 and records a vacuous PASS. Always export the pipeline vars before calling it.
- **Host-fallback drivers must replay the engine's own transitions.** `spur task record
  --transition testing` refuses from `todo`; the pipeline owns `todo → wip` in an implement-stage
  `command.gate` (`spur task update <wbs> wip --no-lifecycle`). Running the states by hand without
  that gate leaves the task unable to reach `done`.
- **Verdict rows have a shape contract.** `verify-answer-lint` accepts `AC-<n>` (hyphen) or the exact
  scenario title, and `spur task verdict` downgrades a MET AC whose evidence type is not executable
  (`test`/`command`) to PARTIAL with "Executable evidence missing" — contract-level guidance needs an
  executable check beside it, or an honest PARTIAL.

Wrapup complete.

**Doc-evolve (per `sp:doc-evolve` wrapup, constitution §5/§6/§7):**
- `docs/00_ADR.md` — 1 confirmed defect repaired: frontmatter `updated_at: 2026-09-20` predated the 2026-09-21 ADR-123 clarification → `updated_at: 2026-09-21`, version 1.49.0 → 1.50.0 (`docs/00_ADR.md:7-8`). ADR numbers/dates/history preserved.
- `docs/03_ARCHITECTURE.md` — clean: §6 workflow sections and engine-boundary invariants verified against code; the 0911 policy adds no new seam (app-internal at the existing `HitlResponder` seam, ADR-123 owns the choice).
- `docs/04_DESIGN.md` — clean: index rows for both touched satellites unchanged → synchronized per §5; no new satellite.
- `docs/design/*` — clean: `cli-contracts.md` (+57) and `workflow-observability.md` (+19) match the real surface (readiness states in `decision-readiness.ts:22-24`, `self status` projection `status.ts:53-66`, validator constraints `workflow-service.ts:685`, ADR-123 anchor present); no contradicting satellite.
- No task/feature corpus writes. Detection commands produced the deltas above; a zero-finding doc is backed by the greps listed.

**Learnings artifact** written to `/Users/robin/xprojects/spur-new-dev-run-0911-ba77/.spur/run/wrap-0911-final-wrapup-learnings.md`:

# Working learnings — wrap-0911 final wrapup

## 2026-09-21

### Task 0911 — Complete DecisionMaker workflow policy, routing, diagnostics and operator guidance (done, verify PASS)

Conventions

- Decision participation is an explicit per-action opt-in: `decision: {mode: never | evidence}` on `hitl.confirm`/`hitl.select` only; `hitl.input` rejects `decision` at parse time. Absent `decision` keeps the 0910 implicit-participation default — historical semantics are preserved, never rewritten.
- Evidence mode accepts only from verified producer-node evidence: confidence ≥ 0.9, strictly dominant choice, and a declared `summaryArtifact` must resolve to a run-registered artifact whose redacted summary equals the producer's recorded outcome. Everything else defers (`answer` var cleared to `""`, `statusVar` records `deferred`).
- Provenance persists additively inside the action's own result (`action_runs.result_json` → `data.decision`); `spur workflow trace` is the projection surface. `show`/`progress` intentionally carry no per-action results — no duplicated ledgers for the same fact.
- CLI commands only project application results; policy, evidence selection and acceptance live in `packages/app` (decision-evidence.ts, decision-readiness.ts) at the existing `HitlResponder` seam. One evaluator shared by the legacy wrapper and the new modes — never copy the acceptance algorithm into runners or skills.
- Offline readiness (`spur self status` → `decisionMaker` object) reports configuration, not health: presence-only key check, no live probe, never echoes the credential value or endpoint URL.

Errors fixed

- Stale-answer routing bug: a deferred evaluation now explicitly clears the answer var, because a previous iteration's `yes` otherwise steers the next transition after a defer. Defer is never encoded as `no`/`cancel`/first-choice.
- `ActionRunDao` ordered only by `created_at`; same-timestamp attempts made "latest producer attempt" ambiguous. Fixed with stable ID ordering and defer-on-ambiguity rather than treating random ID order as chronology.
- `ArtifactDao.artifactsByRunId` projected only path/kind, hiding the artifact id the evidence envelope needs; fixed with a narrowly scoped domain query (id/path/kind constrained by run ID) instead of assuming the projection exposed it.
- Bundled workflow example was only schema-valid, not runnable: `$__hitlAnswer` guard coupling and a `choices`/`options` key mismatch were invisible to `spur workflow validate` until an engine-level test executed the file. Validate ≠ execute; every bundled example ships with one end-to-end test.

Patterns

- Decorator at an existing seam beats re-registration: replacing `hitl.*` runner registrations would duplicate events and variable semantics; decorating the responder keeps one implementation and lets operators disable provider use without touching workflow YAML.
- Parse-time rejection + defensive runtime rejection of malformed `decision` config, with the shared validator mirroring the runtime's exact key and normalization — a validator that reads a different key than the runner is vacuous in both directions; a wrong-key fixture proves it.
- Envelope-bound evidence: `{"schemaVersion":1,"runId","producerNode","producerActionId","summary"}` validated against the run's own recorded action output before use, canonical-path resolution under the run workdir, 8 KiB cap, digest (sha256) over the redacted canonical payload — same evidence ⇒ same digest, new attempt ⇒ new digest.
- Closed reason vocabulary (`accepted`, `policy-never`, `disabled`, `missing-evidence`, `stale-evidence`, `oversized-evidence`, `explicit-defer`, `uncertain`, `provider-unavailable`, …) with generic codes for transport/auth errors; raw evidence text, provider exception text and request bodies never enter provenance or logs.
- Deferred is a successful action execution (`ok: true`) with a routing outcome; invalid configuration fails (`ok: false`) before any provider call. Provider failure is never an engine crash.

Gotchas

- `spur workflow continue --answer yes` delivers only `hitlAnswer` (no `hitlVar`), so pause-state guards must test `"$__hitlAnswer"`; a gate declaring its own `var` and guarding that var is unreachable from the CLI resume path.
- The engine owns `pause: true`, not the action result: a state pauses even when the DecisionMaker already answered — that is what makes "a model answer never skips pause" structurally true. Evidence mode is therefore rejected inside `pause: true` states (split decision evaluation from the operator pause).
- Frozen-mode discipline: legacy semantics are not reinterpreted on invalid input; unknown `decision` keys/modes reject instead of falling back to legacy.
- `repo-wide-tests/adr-supersession.test.ts` inspects the working diff of `docs/00_ADR.md` and tolerates only added lines inside its `amended` ADR list; a dated clarification on an existing ADR must be registered there, and only `spur-check-feature` (not task-local `spur-check`) catches the omission.
- Test doubles drift: `TestProcessExecutor` compared shell guards literally while `EnvShellGuardRunner` passes workflow vars as env — every env-referencing guard silently evaluated false in tests only. Fakes must forward `env` (and the `env-var-hygiene` pre-check rule forbids `process.env` in tests).
- Per-file coverage thresholds can fail a run whose summary reports zero failures (`bunfig.toml` 90% line floor); diff the coverage table against the baseline instead of chasing tests.
- The quality-gate wrapper (`plugins/sp/scripts/quality-gate.ts`) silently runs an empty command and records a vacuous PASS when `wbs`/`qualityGateCmd`/`gateProbeCmd` are not exported — always source the pipeline env first.
- `spur task record --transition testing` refuses from `todo`; the pipeline owns `todo → wip` in an implement-stage gate. Driving states by hand strands the task before `done`.
- Verdict evidence must be executable (`test`/`command`) or `spur task verdict` downgrades MET to PARTIAL — contract-level guidance needs a runnable check beside it.

### Doc-evolve wrapup (this run)

- Drift audit over 00/03/04 + docs/design: the only confirmed defect was 00's frontmatter (`updated_at: 2026-09-20` predating the 2026-09-21 ADR-123 clarification); repaired to `updated_at: 2026-09-21`, version 1.49.0 → 1.50.0. ADR numbers, dates and decision history preserved per §6.1.
- 03 and 04 were correctly untouched: the DecisionMaker policy adds no new seam or invariant (app-internal module at the existing responder seam; ADR-123 owns the choice), and satellite edits with unchanged 04 index pointers are synchronized by constitution §5.
- Tooling footgun: `rg -r` is "replace in output", not "recursive" — a search for `hitlDecisionMaker` displayed every match rewritten to `n`. Use `-n` + explicit paths; `-r` mangles evidence silently.

## 0912 — Post-delivery workflow baseline + pilot selection (wrap 2026-09-22)

- Executor-narration leak: wrapup doc-sync dispatched to `codex` completed in one turn and appended its own narration ("Now let me read...") to `learnings.md` verbatim instead of curated learnings; the run still reported done. A doc-sync step that finishes without producing content should be detected as hollow, not passed through.
- Tier resolution can select an unusable executor: role `coder` → pi with `volc/deepseek-v4-1-flash-260910` → 404 UnsupportedModel, killing the first wrap run at doc-sync. Fix is pinning a working executor (`codex`), not config surgery.
- Inline task-pipeline runs leave `runs` rows perpetually `running` (0912 F1): 10/10 stale at freeze, 7 with out-of-DB terminal evidence. Row closure + ADR-117 emission are the selected pilot (deadline 2026-10-06).
- The proof digest hashes the isolated git tree, not just the task/feature specs — committing untracked deliverables or landing unrelated main commits changes it. Bound registrations must be captured against the exact tree being certified.
- Pre-existing gate failures on main (fleet.ts tsdoc) block every task's gate; repair them in a separately-attributed commit rather than smuggling them into the task's diff.
**Doc-evolve wrapup complete.** Drift audit (deterministic detection + judgment per §7):

**Findings → repairs**
- **T3 drift (fixed):** the workflows reading surface shipped 2026-09-22 across 6 commits (server `GET /api/workflows` + alias in `803c51d09`; web settings tab in `84e420a6e`→`4a8ca580b`) with no satellite and no 04 row — `rg 'api/workflows' docs/` returned zero. Created `docs/design/workflows-reading-surface.md` (endpoint payload, resolution order, error degradation, web view, tests), added the 04 index row + surface section, bumped 04 frontmatter to 1.80.0 / 2026-09-22.
- **00_ADR.md — clean:** frontmatter matches last commit (`df8b92e77`, ADR-123); the 09-22 commits are derived-surface/conformance work (ADR-113/117), no §6.1 choice. No edit.
- **03_ARCHITECTURE.md — clean:** boundaries unchanged (read endpoint via `workflowService`, no new module); inline-run bundling already owned by `workflow-execution-economy.md` (updated in `676a405b4`). No edit.
- **Non-findings:** satellite `doc:` frontmatter variance is mixed-by-convention (§4.3 governs key docs only); `docs/design/prototypes/` is a directory, not an orphan satellite.

**Verification:** re-ran detection — `rg api/workflows docs/` now hits the satellite; disk-vs-04-index cross-check passes. Diff is exactly the two doc files; no task/feature corpus writes.

Artifact written to `.spur/run/992bee7e-44f2-49a6-b2c4-1f4026783d28-wrapup-learnings.md`. Learnings follow.

# Wrapup learnings — run 992bee7e (2026-09-22, WBS 0912)

## 2026-09-22 — Task 0912: post-delivery workflow baseline + task-pipeline pilot selection

### Measurement conventions (working)

- Freeze the cohort before querying: record source commit, source-local CLI + runner versions, selection rules, run/definition identities, execution mode, exclusions and denominators in the artifact itself. A capped discovery sample (e.g. "latest 100 traces, 15 task-pipeline rows") is context, never a completion-rate denominator.
- Deduplicate by persisted run ID; separate inline vs subprocess-pipeline vs fleet using dispatch evidence, not run-name substring guesses.
- Record docs-only and code-changing runs as different classes; never pool pre-fix and post-fix runs into one "improvement" comparison.
- Process exit, workflow terminal state and verify PASS are three distinct facts — name which one a metric uses.
- Leave stale `running` rows untouched during measurement (do not clean/relabel); the row-closure defect is owned by P/D62.
- Keep missing measurements null with explicit coverage (tokens/USD stayed null — E6 owns session/cost joins). No universal reliability percentages from n≤2 per mode; disclose the real denominator (terminal execution denominator was 6).

### Gotchas hit

- Verdict-file mtimes can be bulk merge-copies (all five 0849–0855 verdicts share one second) — never usable as completion times; use persisted terminal rows instead.
- Worktree-local trace DBs mean cohort counts come from the main-checkout DB only — scope the claim to that tree in the report.
- Historical handoff/receipt status is not live truth: recheck current state before building on prior tasks' "done" (I31 0903–0905 + 0906–0909 all rechecked here).

### Decision/report patterns (working)

- INSUFFICIENT_EVIDENCE is a truthful, complete outcome — it finishes the report only and never justifies broader migration; pair it with the smallest missing-evidence experiment and an owner.
- Pilot eligibility = concrete shared cause + observable saved work + unchanged correctness contracts (pure observability changes qualify; anything touching gates/graphs/status semantics does not).
- Freeze the benefit target BEFORE implementation, as counts not percentages (e.g. "every new terminal inline run has ≥1 action_runs row and is terminal — zero rows left to reap"), never a target chosen after seeing results.
- Analytical replay ≠ live proof: label all savings "projected"; a live claim needs ≥3 observed terminal inline runs.
- Promotion deadline is set at decision creation (2026-10-06 here) as a plain calendar date — non-graph candidates get no `config/workflow-candidates.json` entry; rollback design = stop calling the receipts, no schema/graph/config rollback.
- Report convention (i31): sanitized JSON baseline + readable MD decision + one small `<wbs>-check.ts` following the report-check convention, with `--self-test` covering deliberate invalid cases (`CHECK-PASS` / `SELF-PASS` lines); artifacts must be independently checkable (AC7).
- Defect taxonomy (R4/AC4): classify every anomaly as confirmed defect / adoption gap / unknown, each with its existing owner (P = runtime defects, E6 = session/cost joins, I4 = installed-role propagation, D62 = pipeline contracts) — no duplicate implementation tasks before reproduction.

### Root cause reproduced (defect fixed-by-plan)

- Non-terminal inline rows root cause, reproduced live: the executing inline driver never calls `inline-run-setup.ts` receipts (15/15 cohort runs with zero `action_runs`). Selected pilot: wire `--action` per boundary + `--close` at terminal on ONE controlled task-pipeline run; verification commands are `sqlite3 -readonly` count of `action_runs` + `workflow trace --last 20 --json`.

### Doc-evolve wrapup patterns (this wrapup, same date)

- T3 detection shape: rg the real surface (`app.get(` in apps/server, `git log -S 'api/workflows'`) and rg the docs (`api/workflows`, `WorkflowsView` in docs/) — zero doc hits across 6 shipping commits (803c51d09, 84e420a6e, 92e838716, 79a79abbe, b1cea2e5f, 4a8ca580b) proved the drift before any prose was written.
- Repair shape: one new satellite (`docs/design/workflows-reading-surface.md`, frontmatter in the `doc:/area:/status:` style) + 04 index row + 04 surface section + 04 frontmatter bump (1.79.0→1.80.0, updated_at 2026-09-22). Minimal correct repair; 00/03 needed nothing (no §6.1 architectural choice; server boundary unchanged by a read endpoint via `workflowService`).
- Satellite `doc:` frontmatter is mixed-by-convention in docs/design/ — §4.3 governs the nine key docs only; do not mass-normalize satellites during a wrapup.
- Cross-check false positives to remember: `docs/design/prototypes/` is a directory, not an unindexed satellite; a 04-index link-target regex must match `(...)` targets, not `[...]` labels.
Doc-sync repair done and verified; learnings artifact written.

**Drift report (task 0935 wrap · `sp-dev-evolve` §5/§6/§7 pass)**

| # | Doc | Source says | Doc said | Authority | Repair |
|---|---|---|---|---|---|
| D1 | `docs/00_ADR.md` | ADR-124/125/126 dated 2026-09-23 | `version: 1.50.0`, `updated_at: 2026-09-21` | §4.3, T1 | → `1.51.0` / `2026-09-23` |
| D2 | `docs/03_ARCHITECTURE.md` | ADR-124/125/126 change the workflow execution model | no section; §27 ends at ADR-117/118/119/123 | T1 + §6.4 ("mark unbuilt accepted designs explicitly") | added `§28 … accepted design, not built`, `1.51.0`→`1.52.0`, date→`2026-09-23` |
| D3 | `docs/04_DESIGN.md` | index row added for the D64 satellite | `version: 1.81.0`, `updated_at: 2026-09-22` | §4.3, T9 | → `1.82.0` / `2026-09-23` |
| D4 | `docs/04_DESIGN.md:130` | `cli-contracts.md:413` heading is `` `spur agent list [--json] [--specs] [--server <url>]` `` | anchor `#spur-agent-list---json---specs` (dead) | §7.1/§7.2 | anchor → `…---specs---server-url` |

Checks run: `git status`/`git diff` (change set), `rg` (ADR ids 17/17 resolve; satellite §4/§5/§6 match all three `Detail:` pointers; `03` section refs from `00` are all ≤26 so appending is safe), frontmatter parse (§4.1/§4.3 rows match, one metadata block each), slug-accurate relative-link/anchor sweep over the four named owners → **225 links, 0 broken**.

Left alone deliberately: satellite's `§10` forward reference (task 0946 R1 creates it — not drift); `docs/design/*` satellite formatting (no frontmatter by convention); D64 task/feature corpus (CLI-gated, untouched — mtimes 17:15–17:35 vs my 17:40–17:41 edits).

Not claimed: no repo-wide audit — only the four named owners and their outbound references were checked (§7.1).

---

# Wrapup Learnings — run 99ace346 (task 0935 · feature D63)

## 2026-09-23 · Task 0935 — Settle D63 0917 inline-run evidence debt and close the feature

### Conventions

- Doc-sync repair order is authority-first: `00` (WHY) → `03` (HOW) → `04` (index) → `docs/design/*` (detail). A new ADR landing in `00` obligates `03`/`04` in the same change (T1); the satellite carries the detail and `04` carries only the pointer (T9).
- `03` groups an ADR *set* into one section, following the §27 precedent (ADR-117/118/119 share one section). One section per ADR would have added three sections for one feature.
- Unbuilt accepted design must be labeled in the `03` heading itself — `## 28. Workflow Catalogue Refactor — accepted design, not built (ADR-124/125/126)` — because §6.4 makes built/unbuilt a load-bearing distinction, and §27's `— built` and §23's `— accepted design; enforcement pending` headers already establish that convention.
- Section numbering in `03` is append-only: `00_ADR.md` points at `03 §20.3`, `§20.4`, `§21`, `§23`, `§24`, `§25`, `§26` as bare text anchors no link checker can repair. Appending `§28` costs nothing; inserting would silently break those references.
- An ADR's `Detail: … §N` pointer must name a section that exists. Verified all three (ADR-124→§4, ADR-126→§5, ADR-125→§6) against real satellite headings, plus all 17 `Retains:` ADR ids against `00_ADR.md`.
- §4.3 metadata is part of the change, not a follow-up: an ADR appended under the old `updated_at` is drift, and substantive content bumps the minor version (`00` 1.50.0/2026-09-21 → 1.51.0/2026-09-23; `03` 1.51.0/2026-09-20 → 1.52.0/2026-09-23; `04` 1.81.0/2026-09-22 → 1.82.0/2026-09-23). Already recorded as a general rule at `.spur/context/learnings.md:195` — this run applied it rather than re-deriving it.
- Evidence-debt settlement appends a marker-anchored, dated re-evaluation to the original record (`spur:0935-r2-reevaluation`) instead of rewriting the earlier close. Preserve-don't-rewrite keeps the audit trail readable; 0921's review flagged this as the good archival pattern.

### Errors fixed / avoided

- **GitHub anchor slugs do not collapse consecutive hyphens.** A naive slugifier (lowercase → strip punctuation → `\s+`→`-`) reported 30 false broken anchors in `docs/04_DESIGN.md`. The real algorithm lowercases, strips everything but letters/digits/`-`/`_`, then maps each space to `-` without collapsing — 30 false positives became 1 genuine finding.
- **Genuine broken anchor:** `docs/04_DESIGN.md:130` pointed at `design/cli-contracts.md#spur-agent-list---json---specs`, but that heading (`cli-contracts.md:413`) had grown `[--server <url>]` (ADR-121 session-pinned dispatch). Updated to `#spur-agent-list---json---specs---server-url`. A heading that gains a flag silently invalidates every anchor into it.
- **Nearly "repaired" a correct forward reference.** The satellite's `Task 0946 adds the §10 reconciliation table` looked like a dangling anchor (the file ends at §9). Task 0946 R1 explicitly specifies "added as §10 'Catalogue reconciliation'", so the reference is the plan, not drift. Check the task record before repairing an anchor that points forward.
- **Verification caveat:** the repo has no markdown link/anchor checker. `scripts/commands/link-check.ts` checks `bun link` `dist`/`src` staleness, not markdown, and `biome check` ignores markdown. Anchor integrity must be verified ad hoc — here, a small Node script over the named docs (225 relative links, 0 broken after repair).
- **0917's INSUFFICIENT_EVIDENCE stands.** The new cohort (3 real terminal inline runs d6e3ec3f/a3e79428/75fed91a, 19 action_runs) measured a median 2 `agent.run` actions/run at a median 238,500 ms/run — no speed gain to claim. An observability improvement is not a measured speed improvement, so no speed candidate entered evaluation.
- **Promotion-test degenerate assertion:** the `baseline == live` arm was pinned to exact phrasing (`workflow-promotion.test.ts:252,267`); fixture-derived strings are duplicated inline on purpose as a wording lock. That brittleness is intentional, not debt to clean up.

### Patterns

- **Detect deterministically, judge with the LLM** (skill R2). Every claim here came from a command: `git status`/`git diff` for the change set, `rg` for heading/anchor/ADR-id existence, a slug-accurate link script for references, frontmatter parsing for §4.3. A zero-finding result is only credible next to the command that produced zero.
- **Drift-report shape:** `{ doc, what the source says, what the doc says, authority, repair }` — one row per finding, each citing the section that makes it drift (T1/§6.4 for the missing `03` section, §4.3 for stale metadata, §7.1 for the dead anchor).
- **Scope discipline over completeness.** §7.1 makes a comprehensive audit separate scope, so this pass covered the four named owners plus their outbound references — not all 70 `docs/design/*` satellites. Unverified breadth is reported as unverified, not implied.
- **A doc-only change needs no code gate.** With `git status` showing only markdown, `bun run lint` (biome + typecheck) and the test suites prove nothing about the diff. The proportionate verification is frontmatter parse + link/anchor resolution + diff review + proof that no corpus file was written.
- **`docs/design/*` satellites carry no YAML frontmatter** — they open with `# Title` plus `**Area:**`/`**Status:**` or a bullet block. §4.3 frontmatter applies to the numbered docs (`00`–`05`, `99`) only; "fixing" a satellite to have frontmatter would itself be the drift.

### Gotchas

- **The wrapup's `doc-sync` step is a model pass over whatever is uncommitted.** The tree carried a prior session's in-flight D64 work (ADRs 124–126, the satellite, the `04` index row) while the wrapped task was `0935` (D63). The drift belonged to that in-flight set, not to the task's own commit — read `git status` before assuming the wrapped task caused the drift.
- **One writer per working tree.** The repair touched only `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`; the uncommitted D64 task/feature corpus (0936–0947, `D64_*.md`, `INDEX.md`) was left byte-identical — verified by mtime, all 17:15–17:35 against the 17:40–17:41 edits.
- **Corpus writes are CLI-gated.** No `spur task`/`spur feature` write was made and no task/feature file was edited; task receipts stay in task records (§8) and the learnings go to run-scoped storage.
- **A "done" wrap hop still needs its substance checked.** The run log showed `doc-sync` reaching `agent.run` under `--model volc/deepseek-v4-1-flash-260910`. The non-empty `-wrapup-learnings.md` this run produces is the evidence the step ran — a green terminal alone is not evidence (same failure mode recorded at `.spur/context/learnings.md:845`).
Drift audit complete. Batch WBS 0931–0934 read from the validated capture; no task/feature corpus was written.

**Drift found and repaired** (committed as `c5f6be38` `docs(h1): record ADR-127 and sync 03/04 satellites with batch 0931-0933`):

| Doc | Drift | Repair |
|---|---|---|
| `docs/00_ADR.md` | 0931 shipped a cross-cutting execution-model change (per-task worktree isolation, rebase+ff integration, deferred corpus sync) with no decision recorded — T1 violation | Added **ADR-127** (next free number), version 1.51.0→1.52.0, `updated_at` 2026-09-24 |
| `docs/03_ARCHITECTURE.md` | No runtime-model entry for parallel batch execution; §6.2 resume contract omitted the escalation pause | New §29; escalation-pause sentence in §6.2; version 1.52.0→1.53.0 |
| `docs/design/planning-workflow-contracts.md` | Task-pipeline shape stale (missing `[→ escalate]`); vars list missing `maxEscalations`/`escalationQuestion`/`deferFeatureSync`/`__hitlInput`; no escalation contract | Shape + contract paragraph + vars |
| `docs/design/workflow-execution-economy.md` | §3 post-condition enumeration and outcome table omitted the `escalationFile` question signal | Added contract + "escalated (paused)" row |
| `docs/design/workflow-composition-contract.md` | Fact 6 "every step leaves a checked result" had no escalation exception | Added the exception |

**Verified clean / no change needed:** `docs/04_DESIGN.md` (no satellite pointer changed, §4.5); `cli-contracts.md`, `cmd_workflow.md`, `harness-surface-governance.md`, `workflows.md` (already synced in 0932); `harness-surface-governance.md` §1.2 output-check row still matches the validator; frontmatter `owns` paraphrases are the established convention, not drift.

**Verification:** `bun run link-check` OK · `test-pre-check` 47/47 · `test-post-check` 2/2 · `repo-wide-tests/adr-supersession.test.ts` 7/7 · `git status` clean.

**Notes, not commits:** `workflow-shell-ownership.md` per-hook table is a dated snapshot with pre-existing index drift; `e2e-workflow-for-system-development.md`'s "required flags" column legitimately omits optional flags. The 2026-09-24 H1 dogfood report's §2 file-list claim for 0931 is contradicted by the commit stat and code — flagged, not rewritten.

Artifact written to `/Users/robin/xprojects/spur-new-runall-h1-0c62/.spur/run/128dbd87-ec0f-4c1a-a1a6-c7abb3bfc311-wrapup-learnings.md`.

# Wrapup Learnings — H1 batch (0931–0934)

Run: 128dbd87-ec0f-4c1a-a1a6-c7abb3bfc311 · Feature H1 (spur-dev skill umbrella) ·
Batch tasks 0931 → 0932 → 0933 → 0934 (dependency-ordered linear chain) · All four `done`.

## 2026-09-24 · 0931 — Per-task worktrees for parallel batches

Conventions
- A parallel batch makes the **task** the isolation unit: one create-mode worktree per concurrent
  task, cut from the base-ref tip, with its own batch marker carrying a shared `batchId`.
- Integration is **rebase-then-fast-forward only** (`git -C <wt> rebase <BASE_REF>` then
  `merge --ff-only`), serialized in completion order. A batch never creates a merge commit.
- Dependency eligibility is "**integrated onto the base ref**", not "finished" — a task may start
  only when its in-set dependencies have landed on the base ref.
- Generated corpus regions stay single-writer: task pipelines run with the new `deferFeatureSync`
  pipeline var (`"true"` under parallel), so branches never touch feature files or
  `docs/features/INDEX.md`; the orchestrator runs the bounded feature sync plus one
  `spur feature refresh` per touched feature on the base ref after the last integration and commits
  it as one `chore(corpus)` commit.
- Flag surface: `--mode parallel` now **implies** per-task worktrees; `--worktree` with
  `--mode parallel` is rejected ("parallel mode already isolates each task in its own worktree");
  `--concurrency <n>` (default 2, `n ≥ 1`) bounds in-flight pipelines and is a no-op in sequential
  mode.

Errors fixed / gotchas
- `deferFeatureSync` had to be threaded through the record step's post-record sync
  (`config/workflows/task-pipeline.yaml`), because that is the only per-task writer of the feature
  file — `spur task update` never touches the feature `## Tasks` table.
- On rebase conflict: `rebase --abort`, **retain** worktree + branch + marker (`retained`,
  outcome `integration-conflict`), block the dependent subtree under the normal failure policy.
  No auto-resolution, ever.
- New portable plugin script `record-feature-sync.ts` (+ `.mjs` twin) needed a
  `config/plugin-scripts.json` entry; the standalone contract (only `node:*`/`bun:*` builtins,
  relative paths, or `import type`) is the constraint that bites here.

## 2026-09-24 · 0932 — `--answer-text` for input gates

Conventions
- New flag on an existing verb needs the full T3 set: governance ledger row, the
  `docs/design/cli-contracts.md` synopsis, `docs/help/cmd_workflow.md`, and the
  `plugins/sp/skills/spur-cli/references/workflows.md` table/synopsis.
- Gate-kind validation happens **before** any resume claim: `--answer-text` requires a pending
  `hitl.input` gate, `--answer` requires a pending confirm/select gate, passing both is rejected.
  A mismatch is `VALIDATION_FAILED` (exit 2), the run stays `paused`, and no ownership claim or
  metadata mutation happens.
- The answer var is read from the gate's `options.var`, falling back to the kind's default —
  this also fixed the hard-coded `__hitlAnswer` bug for `--answer`.

Errors fixed / gotchas
- Empty `--answer-text` is rejected (`VALIDATION_FAILED`); the text is otherwise stored verbatim.
- The headless guard (0901 R3) must accept **either** answer flag and name both in its message.
- `--async` validates first, then forwards `--answer-text` to the worker exactly like `--answer`.
- A run paused with no gate action (e.g. `interrupted`) accepts neither flag and resumes as today.
- Reuse, don't fork: the per-state action-site walk was extracted to one exported helper and
  shared with the existing violation collector; `pendingGate` resolves the definition through the
  same path `continuePaused` already used.

## 2026-09-24 · 0933 — Pause headless implement on an operator question

Conventions
- `agent.run` gains an opt-in **question signal**, `escalationFile`, as a new member of the
  post-exit contract set (`answerFile | escalationFile | expectFile | requireDiff |
  requiresCapabilities`). A non-empty file after exit-0 means the agent paused instead of
  finishing: the attempt **succeeds** with `data.escalated = true`, and `expectFile`/`requireDiff`
  (including the 0487 scope guard) are skipped for that attempt only.
- It is not a `contract-violation` (nothing was violated) and not an executor failure — it is a
  third thing: a **bounded, non-terminal pause**. The run stays `paused`.
- Freshness rule (0751 R3) applies to the question file too: delete-before-dispatch, so a question
  left by a prior run can never pause the current one.
- The pipeline's `escalate` state is a `hitl.input` gate; its transcript consumer appends Q/A to
  `.spur/run/<wbs>-escalation.md`, removes the question file, and `escalate → implement` re-enters
  the step. `maxEscalations` (default 2) bounds the pause count; exhausting it routes to `failed`
  with the unanswered question appended to the run report.
- Declaration order in the implement routing matters: the escalation bound is checked **first**, so
  an already-exhausted pause routes to `failed` instead of asking forever.

Errors fixed / gotchas
- Extending an observability contract union (`WorkflowAgentContractViolationEvent.contract`) is a
  real doc-visible change; the composition/guard parity baseline had to be regenerated.
- The mechanism touches many parity surfaces at once: `execution-batch.md`,
  `inline-pipeline-driver.md`, the `code-implementation` and `spur-dev` skills, `dev-run.md`, and
  `super-planner.md` all had to move together, or the inline and subprocess drivers diverge.

## 2026-09-24 · 0934 — Re-verify legacy umbrella scenarios, close the batch

Conventions
- Durable tests are the artifact; a feature-level `verifying → done` sync is a separate gate that a
  task-level re-verify does not clear on its own.
- Scenario-keyed evidence: re-keying verdict artifacts with scenario-titled MET rows is the
  documented repair path (`feature-check.ts:927`) for `scenario-unverified` /
  `verdict-rows-match-no-scenario` findings.

Errors fixed / gotchas
- The verify-answer header row is load-bearing: `| AC1 | Status | …` silently parses as **0** AC
  rows (lint: "0 AC row(s)"). Headers must be bare column names.
- `spur task record` before the verdict exists leaves an `L4.testing-verdict-stub`; re-run
  `task record --transition testing` after `task verdict`.
- Inline (host-orchestrated) runs have no pipeline-run row, so `spur task done` needs
  `--provenance-bypass`.
- Rule `sp-runtime-path` fires on **prose**: the literal `config/workflows` in a test comment trips
  it; reword to "bundled workflow definitions".
- `verifying → done` is denied by unsuppressible completion findings on pre-durable-era tasks
  (52 `scenario-unverified` + 3 `evidence-not-recoverable`); this is a policy gap, surfaced for an
  operator decision rather than papered over.
- The sanctioned receipt producer (`spur workflow run feature-verification.yaml`) fails in a source
  checkout: the inline launcher resolves `spur` to the source CLI, and `feature-verification-steps.ts`
  `loadModule` maps it to `packages/app/src/index.ts`, which lacks the `splitLaunchCommand` /
  `ArtifactDao` seams that only the generated bundle re-exports.

## 2026-09-24 · Wrapup doc-sync (doc-evolve)

Conventions
- T1 admission: parallel per-task worktree isolation passes §6.1 ("runtime or shared execution
  model") and binds the batch driver + the shared task pipeline + the corpus generated regions, so
  it was recorded as **ADR-127** (next free number; never reuse/renumber).
- Drift owners for a `task-pipeline.yaml` change: shape + vars + state contracts live in
  `docs/design/planning-workflow-contracts.md` §7.5; ADR-118 stage contracts live in
  `docs/design/workflow-execution-economy.md` §3; composition facts in
  `docs/design/workflow-composition-contract.md`.
- Frontmatter `owns` is a **paraphrase-in-meaning** of constitution §4.1 across every key doc — that
  is the convention, so an inexact paraphrase is not drift and needs no churn (§6.0).
- An index (`04_DESIGN.md`) changes only when its own pointer/title/indexed state changes; a
  satellite edit with an unchanged pointer is already synchronized (§4.5).

Errors fixed / gotchas
- Repo-wide `repo-wide-tests/adr-supersession.test.ts` (e) asserts that the **unstaged** diff of
  `docs/00_ADR.md` only adds lines inside a static amended-ADR allowlist. A brand-new ADR therefore
  fails `spur-check-feature` until it is committed — the test's own comment states the assertion is
  vacuous once committed. Commit the ADR; do not widen the allowlist for a new entry.
- `rg -rn '<pattern>'` is a trap: `-r` is `--replace`, so `-rn` replaces every match with the
  literal `n` and silently corrupts the output. Use `rg -n`.
- Verified (not assumed) CLI surface before "fixing" docs: there is **no** `--worktree` flag on
  `spur workflow run`; `--worktree` is a `dev-runall` batch flag. The 2026-09-24 H1 dogfood report's
  §2 claim that 0931 "included `workflow run` surface (T3 docs: cli-contracts, cmd_workflow,
  harness-surface-governance)" is contradicted by the commit stat and by the code — treat a report's
  file-list claim as unverified until the commit confirms it.
- `docs/design/harness-surface-governance.md` §1.2 "`agent.run` output check" is still accurate:
  the composition measure keys only on `expectFile`/`requireDiff`, so `escalationFile` does not
  change that row.
- Left as out-of-scope notes, not commits: the `docs/design/workflow-shell-ownership.md` per-hook
  table is a dated 67-program snapshot whose `implement:onEnter` indices drifted before this batch;
  `docs/design/e2e-workflow-for-system-development.md`'s "required flags/options" column omits the
  optional `--concurrency`/`--worktree` by design.
- `.spur/run/` is gitignored, so run-scoped artifacts (verdicts, reports, these learnings) never
  enter the commit; the doc repair was committed separately as `docs(h1): record ADR-127 …`.
Doc-evolve (wrapup) complete. Drift report for F96 (0949–0952):

| Doc | Code says | Doc said | Repair |
|---|---|---|---|
| `docs/03_ARCHITECTURE.md` §20.3 | residual sweep shipped in canonical `task-pipeline` (read-only scan in `verify`, blocking → PARTIAL → bounded `verify→test-fix`, settle on `done`) | "The rule stands for any future candidate…" (hypothetical) | replaced with the shipped mechanism; version 1.52.0→1.53.0, `updated_at`→2026-09-24 |
| `docs/00_ADR.md` | ADR-071 note landed 2026-09-24 | version still 1.51.0 / 2026-09-23 | bump 1.52.0 + date (§4.3) |
| `docs/04_DESIGN.md` | index row for `task-residual-sweep.md` landed | version still 1.82.0 / 2026-09-23 | bump 1.83.0 + date (§4.3) |
| `docs/design/workflow-composition-contract.md` | pipeline now carries residual completeness | Status omitted it | Status sentence added (T9) |
| `docs/design/task-residual-sweep.md` | shipped | already `shipped-design` | clean |

Verified clean: no new public `spur` noun/verb; `01_PRD`/`02_ROADMAP` unaffected; key-doc frontmatter matches §4.1; `AGENTS.md` routing unchanged.

**Open drift, tool-owned (not raw-edited per your constraint):** `docs/features/INDEX.md` still shows F96 `[verifying]` while the record is `status: done`. `INDEX.md` is generated (§3) — repair with `spur feature refresh --feature F96`.

Artifact written to `/Users/robin/xprojects/spur-new/.spur/run/67b2f60d-90a8-4821-a0c3-f22b8a9ac498-wrapup-learnings.md`.

# Working learnings — 2026-09-24 · F96 residual sweep (0949–0952)

## 0949 — Residual scanner script (scan / fold / settle / report)

- **Pattern:** one script, four modes, pure exported parsers + a thin `main(argv, env)` guarded by
  `import.meta.main` — mirrors `plugins/sp/scripts/wrapup-steps.ts`. No class hierarchy.
- **Gotcha:** the Review `Priority` column position varies between writer styles
  (`| Priority | Dimension | Location | Finding |` vs `| # | Priority | Dimension | Finding | Location |`).
  Locate columns by header name, never by fixed index. Priority cells carry suffixes (`P3 (minor)`);
  match `^P[1-4]`.
- **Gotcha:** the diff source must be `git diff --unified=0 <base>` (covers committed **and**
  uncommitted) plus `git ls-files --others --exclude-standard` for untracked files (full content
  counts as added). Parse `+` lines, not `+++`, and track new-file line numbers from hunk headers.
- **Convention:** task file path and feature id come from `<spur-bin> task show <wbs> --json`
  (`filePath`, `content`, `frontmatter.feature_id`) — never guess the folder.
- **Gotcha:** a missing `<wbs>-base.sha` (standalone verify) sets `scanned.diff-marker=false`;
  the scanner never guesses a base.
- **Pattern:** item id = `category:sha256(location + normalized text)[:8]` with whitespace-collapsed
  normalization, so a deferral entry written by the fix hop still matches on the next re-scan.
- **Convention:** a standalone-shipping plugin script is registered `contract: standard` with an
  `.mjs` twin in `config/plugin-scripts.json`, added to `build:scripts` via
  `superskill script convert sp <file>.ts`, and checked by `script-contract-check.ts`.
- **Convention:** observe-only under ADR-071 — `scan` writes only under `.spur/run/`; `settle` is the
  sole mutation path; deletion is scoped to regular files matching `<tmp-dir>/<wbs>-*`, never a
  directory.
- **Pattern:** CLI-mode tests use a stub `spur-bin` script that records argv — settle/report are
  testable without a live CLI.
- **Gotcha:** `spur task create --feature` carries a 300 s dedup guard; `--skip-ready` files a
  follow-up without dispatching a model.
- **Evidence:** 19 tests in `plugins/sp/tests/residual-scan.test.ts`; fold idempotent; repo gate
  PASS (8935 tests, digest `sha256:cf4c9f43…`).

## 0950 — Wire the residual sweep into `task-pipeline.yaml`

- **Pattern:** each new action is `kind: shell` with the same resolution as quality-gate —
  repo-first, then `superskill script path sp <name>.mjs`, failing closed; `.mjs` runs under `node`,
  `.ts` under `bun` (`case "$S" in *.mjs) RUNNER=node ;; *) RUNNER=bun ;; esac`).
- **Ordering invariant:** `scan`+`fold` must run after `spur task verdict` and **before** the jq
  proof bind, so the bind certifies the downgraded PARTIAL verdict and the existing `verify →
  test-fix` edge remediates within the existing budget.
- **Decision:** `scan`+`fold` is one hard action — a scanner crash fails verify closed (the
  `verify → failed` catch-all routes a missing/malformed verdict). `settle` and `report` are soft
  (`exit 0`) and must never change the outcome.
- **Gotcha:** `record`'s first action `run.artifact` registers `<wbs>-verdict.json`; nothing may
  rewrite the verdict or create task files before that registration — hence `settle` runs on `done`
  entry, not `record`.
- **Gotcha:** the fix counter (`<wbs>-test-fix-attempt`) resets only on quality-gate `run`, so a
  fresh `/sp:dev-run` gets a fresh budget.
- **Gotcha:** a single shell action is capped at 10 commands by the composition limit — the test-fix
  residual block had to be its own action.
- **Convention:** `config/workflows/` is the YAML SSOT; `apps/cli/config/` copies are generated by
  `bun run --filter @gobing-ai/spur build:bundle`.
- **Pattern:** resilience tests assert action ordering by index (`verdict < scan+fold < '+ {proof:'`),
  fail-closed exit, twin-fallback string, and `shellCommands('done')[0]` containing settle.
- **Gotcha:** do not touch the `verify → record` guard, `run.artifact` options,
  `qualityGateMaxFixAttempts`, or the verify agent input (`--fix none` stays).
- **Evidence:** 5 new resilience tests + 2 smoke stubs; `spur-check` PASS 8940 tests.

## 0951 — Standalone verify, next-router C6, owning docs

- **Decision:** C6 is a HITL STOP, not a fix hop — by the time it fires the bounded remediation loop
  has already failed; repeating it unattended burns quota with no new information.
- **Convention:** shipped surfaces reference plugin scripts only via
  `superskill script path sp residual-scan.mjs`; script-contract-check rule 4 forbids
  `bun plugins/sp/scripts/` there.
- **Pattern:** standalone verify stays observe-only — `fold` rewrites only `.spur/run/` artifacts, so
  `--fix none` semantics hold; the fold sits between the verdict write and `spur task record`.
- **Convention:** ADR changes are dated notes appended under the existing ADR; never renumber.
- **Gotcha:** the skill-structure test carries a per-skill byte baseline; new contract prose requires
  bumping it (code-verification 31_203 → 32_146) — and that bump is explicitly not permanent.
- **Gotcha:** `bun run validate-commands` (40/40) gates command-doc surfaces.
- **Pattern:** a parity test asserts exactly one C6 row, a HITL STOP dispatch cell, that it prints
  `residual-report.md`, and that it never auto-dispatches.
- **Evidence:** routing-table-parity 5 pass; validate-commands 40/40; ADR-071 note + help "Leftovers"
  subsection + `shipped-design` flip in tree.

## 0952 — `dev-runall` batch wrap covers only done tasks

- **Error fixed:** `dev-runall.md` contradicted itself — the flag table said `--wrap` runs "per task"
  while the body said once per batch. Resolved to once per batch over the done subset, with the
  per-task wording removed.
- **Decision:** filtering lives in the batch driver (skill prose), not `wrapup-pipeline` — the wrap's
  hard refusal of non-`done` tasks stays an invariant; the driver stops handing it tasks it would
  refuse.
- **Decision:** omit `vars.feature` on a partial batch so the wrap stays truthful — learnings and
  metrics are still captured, but the feature does not advance.
- **Gotcha:** advancing a feature while some of its batch tasks are unfinished overstates completion.
- **Pattern:** an empty done subset skips the wrap with a reason instead of failing.
- **Convention:** keep the flag contract in sync across `dev-runall.md`, the `dev-operations.md`
  runall entry, and the help doc `--next` chain section.
- **Evidence:** `execution-batch-contract.test.ts` 20 pass; validate-commands 40/40; `spur-check`
  PASS 8941 tests.

## Wrap-up (doc-evolve, 2026-09-24)

- **Drift repaired:** `docs/00_ADR.md` version 1.51.0 → 1.52.0 (the ADR-071 note landed without a
  bump); `docs/04_DESIGN.md` 1.82.0 → 1.83.0 (the index row landed without a bump);
  `docs/03_ARCHITECTURE.md` §20.3 replaced the "any future candidate" hypothetical with the shipped
  mechanism (1.52.0 → 1.53.0); `docs/design/workflow-composition-contract.md` Status now names
  residual completeness.
- **Lesson:** a doc-content commit must bump the owning doc's minor version and `updated_at` in the
  same commit (§4.3). Both `00` and `04` missed it; the wrapup had to repair it.
- **Open drift (tool-owned — not raw-edited):** `docs/features/INDEX.md` still shows F96
  `[verifying]` while the feature record is `status: done`. `INDEX.md` is generated (§3 forbids raw
  writes); repair with `spur feature refresh --feature F96`.
- **Verified clean:** no new public `spur` noun/verb; `01_PRD`/`02_ROADMAP` unaffected; key-doc
  frontmatter (`owns`/`authority`/`edit_rules`/`sync`) matches constitution §4.1.
## Drift report — 2026-09-25 (wrapup run `f18dd06e`, batch 0937–0946)

Drift probe: `clean=false` → doc-sync required. Repaired 4 findings; 1 reported open (out of key-doc remit).

| # | Doc | Reality says | Doc said | Authority | Trigger | Repair |
|---|-----|--------------|----------|-----------|---------|--------|
| 1 | `03_ARCHITECTURE.md` §28 | ADR-124/125/126 shipped (batch 0937–0946) | "accepted design, **not built** … nothing here is shipped behavior" | 03 (§6.4) | T1 | Retitled "built (ADR-124/125/126; tasks 0937–0946)"; opening now states implemented/opt-in; two bullet tense fixes; version 1.53.0→1.54.0 |
| 2 | `00_ADR.md` | Three decisions accepted and implemented | ADR-124/125/126 `Status: **Proposed**` — outside the register vocabulary (`Accepted`/`Accepted (design)`/`Superseded`/`Skipped`) | 00 (§6.1) | T1 | In-place editorial correction to `Accepted` (no addendum, §6.1); version 1.52.0→1.53.0 |
| 3 | `design/workflow-catalogue-refactor.md` | All phases landed; §10 recorded | `status: proposed`, `- **Status:** Proposed`, "Task 0946 **adds** the §10 table", "**Expected** removal", "**needs** an upstream release" | 04 satellite (§6.5) | T3/T9 | `status: implemented`; `updated_at`→2026-09-25; `related` += 0943–0946; four stale future-tense statements made current |
| 4 | `design/observability-contracts.md` | Migration 0049 adds nullable `runs.terminal_reason`; `RunDao.traceRowById` selects it; HTTP DTOs do **not** project it | Column absent from its owning satellite | 04 satellite (§6.5) | T3 | Added "Terminal reason (0937)" paragraph; `updated_at`→2026-09-25; `related` += 0937 |

**Reported open (not edited):** `docs/help/cmd_workflow.md` catalogue table still lists `basic.yaml` and `feature-dev.yaml` — neither exists in `config/workflows/` (0866 retirees). Hand-maintained help doc, outside the key-doc remit; `help-doc-parity` checks flag sets only. Flagged by 0946's review as a doc-evolve follow-up — needs an operator scope call.

**Zero-delta checks (with the commands that produced zero):**

- `docs/04_DESIGN.md` — index row 66 pointer/title/indexed facts unchanged (§4.5 requires no ceremonial edit); `rg -n "D64|proposed|not built" docs/04_DESIGN.md` → one row, no status word.
- Real CLI surface vs `docs/design/` — batch already synced `cli-contracts.md`, `fleet-config-declaration.md`, `workflow-composition-contract.md`; `rg -n "decideDecisionMaker|terminal_reason" docs/design/` → present in the owning D64 satellite.
- §4.3 contract-verify — `00` authoritative/§6.1, `03` derived/§6.4, `04` derived/§6.5, `99` authoritative-on-process/§6.8 all match §4.1; `updated_at` refreshed only where content changed.
- Config keys — `workflow.decideDecisionMaker` documented in `03 §28` + D64 satellite §6; `configuration-contracts.md` does not enumerate workflow booleans (no drift).
- `run-record-contract.md` — `--close --reason` flows to the DB column, not `.state.json`; state-file field set unchanged (`grep` of the writer) → no drift.
- Event catalog — `workflow.run.finalized` payload unchanged in `observability.ts` → no drift.

**Gates:** `bun run lint` (biome 1110 files + typecheck, all 7 workspaces) PASS · `bun run link-check` PASS. Full suite not re-run: diff is markdown-only and biome ignores markdown, so no test surface changed. `git status` = the 4 intended files + the run artifact.

**Skipped:** `docs/help/cmd_workflow.md` repair (out of remit, reported above) and ADR status addenda (status-vocabulary alignment is editorial per §6.1 — delivery evidence stays in the tasks).

---

# Working learnings — D64 batch (WBS 0937–0946)

Measured workflow-catalogue refactor: conventions, errors fixed, patterns and gotchas.
Sources: `docs/tasks5/0937…0946` (Q&A / Solution / Review), batch commit `4a8f7daa8`,
wrapup run `f18dd06e-159c-4399-809f-dcb12e02b757`.

## 2026-09-23 — refinement and design decisions

### 0937 — closed terminal reason on every run

- **Reason persistence belongs in the engine facade, not a Spur side table.** The engine owns
  `finalizeRun`; a Spur table would be a second writer. `AGENTS.md` mandates fixing
  `@gobing-ai/ts-*` facades rather than adding Spur workarounds.
- **The engine reason stays an opaque string; Spur owns the enum.** Keeps ts-libs vocabulary-free
  and makes classification an application concern (`packages/app/src/workflow/terminal-reason.ts`).
- **Bookkeeping is a report-side constant, not a column.** The workflow name already determines it;
  a column would be a redundant writer (`BOOKKEEPING_WORKFLOWS`).
- **Legacy nulls read `unclassified`** — no backfill.
- New `runs` columns follow the guarded-ALTER + table-absent-skip pattern (`runs.external_key`
  precedent) and stay byte-compatible with the drizzle file.

### 0938 — reproducible cost baseline

- **Extend `scripts/commands/real-run-cost.ts`** rather than add a command or domain query: one
  owner per metric, and the promotion measurement shape is reused.
- **Retry = repeated state visit within a run** — deterministic from `transition_runs`.
  `test-fix-attempt` files are ephemeral and absent from the DB.
- **Nearest-rank percentiles** — deterministic, no floating-point interpolation.

### 0939 — two-tier `spur-check` with fingerprint-bound receipts

- **The plugin script cannot value-import `ProofInputFingerprint`** (plugin standalone contract).
  Take the digest the pipeline already passes: `env.proofDigest` (captured by `proof.fingerprint`)
  or `inline-run-setup --fingerprint`.
- **Light-tier related tests use a filename mapping, not an import graph** — deterministic and
  cheap; the full tier remains the safety net.
- **A receipt is reusable only from the full tier** — preserves "review is entered only after a
  green full gate".

### 0940 — check-receipt reuse (measured candidate)

- **Premise error corrected:** `verify`, `record` and `precheck` never ran the gate. The real
  duplicates are model-stage checklists that re-run tests, and a no-progress `test-recheck`.
- **No new YAML states.** The recheck skip lives in `quality-gate.ts`, which both surfaces already
  share.

### 0941 — non-pausing `decide` action

- **v1 methods are `choice` and `noul` only**; `ask`/`score` are deferred until a candidate needs
  them.
- **Backends are whatever the installed DecisionMaker supports** (typesafe, laya-local). `fm-local`
  does not exist and was not invented.
- **Config key is `workflow.decideDecisionMaker`**, a sibling of `workflow.hitlDecisionMaker`; it
  superseded the drafted `workflow.decide.enabled` so `WorkflowConfigSchema` keeps one naming
  pattern.

### 0942 — opt-in fleet executor for `agent.run`

- **Surface parity is proven by a trace key-set test.** `inline-pipeline-parity-check` compares
  action/guard kinds only and stays unchanged.
- **`agent.run` never launches a fleet member** — it dispatches to running members only (ADR-116);
  launch stays with the operator or fleet tooling.
- **Fallback happens only when declared** (`executorFallback: traditional`); otherwise the stage
  fails explicitly as `failed-agent`.

### 0943 — triage lanes and failure-class routing

- **Triage produces `mode` for the existing fast-path edges** — no new skip edge; reuses 0587
  proportional routing and its route-reason log.
- **Deterministic checks run before the model:** sensitive paths and diffs over 400 lines are
  decided without `decide`.
- **Failure class `retryable` still counts an attempt**, so the loop stays bounded by the existing
  cap.

### 0944 — skip clean model passes

- **The drift probe produces `mode` for the existing fast-path edge** — no new edge.
- **Skipping doc-sync also skips learnings capture** — accepted as a measured tradeoff in the
  candidate verdict (if material, the verdict is `retire` or split learnings into cheap capture).
- **history-anatomy is measurement only**; its graph decision moved to 0946.
- **The task title was kept**; the narrowed scope is recorded in Background rather than a rename.

### 0945 — idea-pipeline guard legibility

- **Design-approval rejection maps to `retry-exhausted`** (the edge fires only after the revise
  budget is spent). The closed enum has no `rejected`, and adding one would reopen 0937's enum.
- **The truth-table test is written before the rewrite** — the regression proof that legibility
  changed nothing.

### 0946 — catalogue reconciliation

- **Mechanical retire rule: zero real runs AND (no live caller OR example-only).** Reproducible,
  and prevents cost-only retirement of a live surface.
- **Bookkeeping workflows are judged on correctness only** — their runs are lifecycle transitions,
  not work.
- **This task owns the history-anatomy graph decision** (moved from 0944).
- **`spur-check-feature` runs once, here** — the last D64 task.

## 2026-09-24 — Q&A closure

- Every D64 task's Q&A records "Design accepted (2026-09-23) … with ADR-124/125/126 at **Proposed**
  status". That wording is historical at acceptance; after implementation the register status moves
  to `Accepted` and the satellite to `implemented`. **Task corpus keeps the historical statement —
  doc-evolve must not "fix" task records.**
- The Q&A sections carry the load-bearing decisions (refuted premises, deferred items, naming);
  the Solution `Deviations` paragraphs carry the shape changes. Both are the cheapest source of
  learnings for a batch wrapup.

## 2026-09-25 — implementation, review, doc-sync

### 0937

- **Upstream-first sequencing:** the `ts-dual-workflow-engine` 0.5.6 release (facade `reason` +
  transition `terminalReason`) is a separate operator-authorized phase; the catalog pin bump is part
  of the task.
- **Deviation:** `finalizeRun` took the reason as the **5th** param (after the existing `fence`),
  not the designed 4-arg shape — required for legacy-adapter assignability.
- Decorators classify only `{status, engineReason}` (they hold no action context);
  `failed-agent`/`failed-timeout` reach the column via declared YAML reasons or context-bearing
  callers.
- **The plugin-side enum is a copied literal** (standalone contract) — it needs a copy↔export parity
  test (`inline-run-close-reason.test.ts`).
- **Review fix:** `--close --status failed` without a reason (or with a non-enum reason) must exit
  nonzero **before any write**.

### 0938

- **A "digest mismatch" review finding was rejected as a false positive:** the reviewer conflated
  the gate-log hash with the proof-input fingerprint. Verify a fingerprint's provenance before
  acting on a mismatch claim.
- The `.md` twin of the baseline report was missing a section — keep the twin additive-only.

### 0939

- A **light-tier run after a full receipt demoted the receipt**; fixed with `preserveFullReceipt`.
  Receipt tier must never regress.
- Check truth keeps exactly one writer per task.

### 0940

- Comment placement drift plus a stale generated twin; no YAML change (dedup lives in the shared
  script).

### 0941

- **Gate hardening spanned three hops.** An app-layer `loadSpurConfig` call violated the boundary
  rule; the fix threads the flag as an explicit parameter from the composition boundary (facade
  derives it via `resolveDecideDecisionMakerEnabled`).
- A stale `inline-run-setup.mjs` twin and an example-YAML regression followed the guard-idiom
  change — **regenerate twins and re-run the example workflows after a guard rewrite**.

### 0942

- **`fallbackReason` stamping could be bypassed** — stamp it at the single write point.

### 0943

- **Rename-only diffs bypassed the sensitive-path classifier**; fixed by expanding the diff path
  set (`expandDiffPath`). Path-based classifiers must see both sides of a rename.
- A **dead `test → test-fix` edge** was removed rather than left as graph noise.
- Gitignored bundle twins went stale — regenerate after source changes.

### 0944

- **The probe fails safe:** an empty or unparseable Solution section marks the run dirty so
  doc-sync still runs, rather than skipping it.
- The doc-owned path list must mirror the constitution's ownership table, not an ad-hoc list.

### 0945

- **Out-of-contract design values fail open** — validate the enum at the seam.
- Guard legibility came from named guard files plus a declared terminal reason on every failure
  edge.

### 0946

- **Evidence snapshot drift:** re-pin the measurement window before publishing a decision table.
- Retirements are recorded in `retirements[]`; a delete without that record is an unrecorded
  retirement.
- **Deferred finding:** `docs/help/cmd_workflow.md` still lists the 0866 retirees `basic.yaml` and
  `feature-dev.yaml` (neither exists in `config/workflows/`). It is a hand-maintained help doc,
  outside the key-doc remit, and `help-doc-parity` only checks flag sets — so it stays open.

### Doc-sync (this wrapup pass)

- **Drift found:** `03 §28` still read "accepted design, not built" while the batch shipped it;
  ADR-124/125/126 were `Proposed` (outside the register's `Accepted` / `Accepted (design)` /
  `Superseded` / `Skipped` vocabulary); the D64 satellite was `status: proposed` with future-tense
  §8/§9; and `runs.terminal_reason` (migration 0049) was missing from its owning satellite.
- **Repair:** in-place editorial status corrections (no addenda — §6.1), satellite
  `status`/`updated_at`/`related`, and one schema paragraph in `observability-contracts.md`.
- **`04_DESIGN.md` needed no edit:** its index row's pointer, title and indexed facts were
  unchanged (§4.5) — a zero-delta, not an omission.
- **Gotcha — rendered identifiers can lie.** The harness's bash output aliases repeated long tokens
  in long outputs (e.g. `terminal` → `n`, which made `runs.terminal_reason` look like `runs.n`).
  Never conclude a rename from rendered output: verify with `grep -c`, the `read` tool, or an
  `edit` match (which fails loudly on aliased text).
- **Scope discipline:** the doc-evolve operation owns the key documents (`00`–`05`, `99`,
  `AGENTS.md`, `docs/design/*`). Findings outside that set (e.g. `docs/help/`) are reported, not
  edited.
## 2026-09-26 — task 0962 (workflow-service decomposition, Groups A + B)

**Inline-pipeline driver mechanics (hard-won, will recur).**

- A `task-pipeline.yaml` shell action ends with `exit 0`; running such a command inside a bash *function* terminates the whole harness script silently. Wrap each action body in a subshell — `( eval "$cmd" )` — and read `$?` from the subshell.
- `set -u` plus a YAML command that embeds `$m`/`$wbs` inside a double-quoted `jq` filter trips "unbound variable" on the harness, not on the action. Escape every `$` the YAML's own single-quote context would have protected, or drop `set -u`.
- `proof.fingerprint` covers the task file, so any corpus write between the quality-gate capture and the `record` hop invalidates `run.artifact`'s `proofBinding: 'current'`. Correct order: capture digest → `record` (validates the binding) → done-probe (flip checklist boxes) → `done`. Flipping the boxes early cost one full round-trip of revert + re-verify.
- `updated_at` frontmatter churn does **not** change the proof digest — regenerating the same section bodies restored the exact captured digest. The digest is content-stable against corpus bookkeeping.
- `quality-gate.ts recheck` never rewrites the check receipt (only `run` does), so `receiptFailsAtDigest` can never fire after a `run` recorded a different digest. Every recheck re-runs the whole gate — budget ~9 minutes per recheck on this repo.
- `residual-scan fold` is anti-laundering: it preserves an existing `PARTIAL` and never upgrades to `PASS`. Re-derive the verdict from the answer file *before* folding, or the fold keeps a stale downgrade.

**Move-refactor gate calls.**

- `require-corresponding-test` (enforced by `test-pre-check --fail-on warning`) requires a `<module>.test.ts` for **every** new source module. A pure move that creates two modules must also create two test files, or the quality gate fails on a rule finding rather than on behaviour. Budget for it when planning a decomposition.
- `task record --solution-from-diff` preserves a hand-authored `## Solution` verbatim and generates `## Testing` / `## Review` from the verdict; it ticks the Requirements boxes but leaves AC/Plan unchecked for the done-probe.
- `verify-answer-lint` resolves an AC row by the bare feature-scenario title or the `AC-N` ordinal — use the scenario title so `feature-check` L4 traceability matches.

**Environment sensitivity.**

- `packages/app/tests/workflow/idea-pipeline-routing.test.ts` ("0945 routing truth-table parity") declares its own 60000 ms timeout and performs ~3,400 `/bin/sh` spawns. Runtime tracks host load: ~86 s at load 13.7 on 10 CPUs (times out, red gate) versus ~57 s at load 8 (green). `bun run spur-check` is therefore load-sensitive on a shared box; a red gate from this test alone is environmental, not a regression.


## 2026-09-26 · incident: worktree evidence lost at closeout (task 0964 wrap)

- What: `git worktree remove` executed before verifying the evidence copy; the `cp -p spur-new-dev-run-0964-bf63/.spur/run/0964-*` glob used a wrong relative path (worktree is a SIBLING of the primary checkout, needs `../`), failed silently under `2>/dev/null`, and the run-scoped artifacts (verdict/residuals/review-report/gate logs/runlogs 64be6f77 + 13c9e002) were deleted with the tree. No TM snapshot, no Trash.
- Lesson: (1) sibling checkouts need `../` paths — verify with `ls` BEFORE the destructive op; (2) never `2>/dev/null` a cp that is the only copy; (3) worktree closeout order = copy evidence → verify listing → THEN remove.
- Residual: conclusions survive (task doc Review section, done_reason, commits 39824159/dc127d5f, metrics ledger, pi subagent transcripts); only the gitignored run scratch is gone.
**Verification & confidence**

| Claim | Evidence | Confidence |
| --- | --- | --- |
| `recheck` now persists the receipt (write gated on `!noProgressSkip`) | Read `plugins/sp/scripts/quality-gate.ts:637-665` directly this session | HIGH |
| `docs/design/workflow-catalogue-refactor.md` lacked the writer rule before my edit | Read lines 60-175; only tier-scoped claim at :87 | HIGH |
| `plugins/sp/skills/spur-check/SKILL.md:63` is now false | Read line 63 + the source it describes | HIGH |
| Both satellites had stale `updated_at` | `git log -1 --date=short` = 2026-09-26 vs frontmatter 09-25 / 09-24 | HIGH |
| `03_ARCHITECTURE.md:1114` omitted `source` | Read lines 1100-1129 before editing | HIGH |
| No ADR entry required (§6.1 bug-fix exclusion) | Read §6.1 + ADR-124/125 text; judgment call on "restores an existing contract" | MEDIUM |
| `04_DESIGN.md` needs no edit (§4.5 unchanged pointer) | Read :66 and §4.5 | HIGH |
| Repairs pass gates | `spur rule run --json` → 49 rules, `findings: []`. Biome ignores `.md`, so no formatter check ran on these files | HIGH |
| Learnings below are faithful to 0976 | Sourced from the task record and the four implementation commits, not memory | HIGH |
| `retryable` has no other stale reference | `rg` over `docs/`, `config/`, `plugins/sp/skills` — bounded to those paths, not repo-wide | MEDIUM |

Not verified: I did not run the repo test suite or `bun run spur-check` — the changes are documentation-only and no test asserts on this prose.

## 2026-09-26

### Task 0976 — Fix gate-recheck receipt persistence and unreachable FSM decisions (feature I31)

#### Errors fixed

- **A write gated on the wrong axis makes a declared fast path unreachable.** `quality-gate.ts` gated the check-receipt write on `mode === 'run'`, while the no-progress skip compared `receipt.inputDigest === currentDigest`. Because only `run` ever wrote a receipt, any `recheck` at a digest newer than the last `run` could never match, so the declared `check.skipped-no-progress` path was dead code. Observed cost in one task: three full gate invocations (67 s, 541 s, 349 s), with the 349 s `recheck` leaving the receipt byte-identical. Fix: gate the write on `!noProgressSkip` (`plugins/sp/scripts/quality-gate.ts:642`) so whichever mode actually evaluated the digest persists it.
- **A guard set implying three outcomes while only one is reachable is a silent bug, not a harmless default.** `decide test-fail-triage` always returned `{"value":"fix","degraded":true,"reason":"disabled"}` on the inline path, so the `jq -e '.value == "retryable"'` guard could never pass. The failure was invisible because the default was usually the right answer; it only surfaced when the gate failure was environmental. Fixed on two axes: record provenance (`source: 'model' | 'default'` on `DecideResult`) and collapse the dead lane (`choices: [fix, stop]`, `test-fail-triage → test-recheck` edge removed).
- **A spawn-bearing test inherits the suite's wall-clock load.** `EnvShellGuardRunner > passed reflects exit code` timed out at bun's 5000 ms default inside a concurrency-20 full suite, yet ran 8 pass / 116 ms in isolation. Fix pattern: inject the executor for the semantics case (removes the wall-clock dependency entirely), keep real-spawn cases end-to-end but give them an explicit `SPAWN_TIMEOUT_MS = 20_000` with a comment naming spawn cost as the reason.

#### Patterns

- **Anti-laundering by omission.** Rather than adding a "don't downgrade PASS→FAIL" rule, the receipt write is simply skipped on the no-progress path. A skip that writes nothing cannot launder a FAIL receipt into PASS — the invariant holds by construction instead of by check.
- **Provenance beats a resolvable backend when the fallback is the intended answer.** Closed Q&A chose deterministic default (b) over wiring a backend (a): an inline driver must not depend on a configured backend. The honesty requirement is met by recording `source: default`, not by making the model decide. `retryable` reachability in the original AC was explicitly superseded by the collapse.
- **Provenance threads through every surface or it is not provenance.** `source` had to land in four places to be readable: `decide.ts` (the field), `inline-run-setup.ts` service (threading), the plugin script (`decide node=… value=… source=… reason=…` in the run log), and the tests pinning it in stdout, resultFile and run log.
- **Test the negative case for a conditional write.** The receipt tests assert both directions: the second recheck at an unchanged digest writes nothing and runs no gate command, and a green recheck persists PASS *only because* the gate actually ran (`quality-gate-receipt.test.ts:518,550`).
- **A collapsed enum leaves a boundary-value test behind.** `guard-parity.test.ts` dropped the retryable edge from the baseline fixture but kept `retryable` as a boundary value, and `task-pipeline-triage-routing.test.ts` made a stale `retryable` row fail closed — the removal is pinned, not just deleted.

#### Gotchas

- **Inline `--worktree` runs destroy their own provenance.** The worktree's `spur.db` dies with `git worktree remove`, so run rows become unqueryable and evidence survives only if copied out by hand. Reproduced independently here; owned by 0975.
- **Generated bundles are part of the diff.** Source edits to `plugins/sp/scripts/{quality-gate,inline-run-setup}.ts` require regenerating `*.mjs`, `plugins/sp/lib/inline-run.generated.mjs` and the CLI config bundle — `config/rules/structure/protected-files.yaml` also needed a guard exemption for the new logging.
- **Empty-implement violations fire on verification-only re-runs.** When a task's code already landed, `requireDiff` sees zero non-corpus changes and raises the 0424 R3 violation. `requireDiffAllowCleanCheck: true` admits the pass when `spur task check <wbs>` is green; a failing check keeps the violation with the check output named in the error. Static YAML option by design (ADR-115) — deliberately no run-var knob.
- **Don't claim a performance target from one run's gate invocations.** The 0912 baseline marks F3/F4 INSUFFICIENT_EVIDENCE pending a 3-run sample, so the 67/541/349 s numbers are this run's own measurements, not a target.

#### Conventions

- **A bug fix restoring a declared contract needs no ADR** (constitution §6.1). 0976 restored what ADR-124/125 already declared, so `docs/00_ADR.md` correctly took no entry — only the owning design satellites and `03`'s mechanism description needed synchronization.
- **Doc sync lands in the same commit as the behavior change.** `e2e24a689` carried `docs/design/workflow-catalogue-refactor.md` with the `decide.ts` change; `f3a555104` carried `inline-pipeline-driver.md` with the run-log line; `954f2a6f1` carried `planning-workflow-contracts.md` with the `requireDiffAllowCleanCheck` option.
- **Frontmatter `updated_at` is the part in-commit doc sync forgets.** Both satellites had 2026-09-26 content edits under a 2026-09-25 / 2026-09-24 `updated_at`, and neither listed `0976` in `related` — repaired during wrapup.
- **Claims in prose descend into skill docs.** `plugins/sp/skills/spur-check/SKILL.md:63` still asserts "Only `run`/`full` writes a reusable receipt," which 0976 falsified. Behavior changes need a grep of the skill/reference surface, not just `docs/`.
Drift repair (task 0967, commit `b15e13d2f`):

- **docs/design/session-pinned-dispatch.md** — §6 said `runAgentLoop` keeps `memberSession = {...}` inline; after 0967 the state lives in `packages/app`'s `MemberSession`. Added dated amendment, appended `"0967"` to `related`, bumped `updated_at`.
- **docs/03_ARCHITECTURE.md** — §14.1 fleet paragraph never recorded the member-session seam; added the current-topology clause (MemberSession ownership, mode ladder, reason-named reset ledger rows), version 1.55.0 → 1.56.0.
- **docs/00_ADR.md** — no edit: 0967 enforces ADR-021 and changes no ADR-121 decision or invariant; constitution §6.1 bars non-decision entries.
- **docs/04_DESIGN.md** — no edit: index rows (session-pinned-dispatch, fleet-config-declaration) remain accurate; no new satellite or CLI surface.
- **docs/design/fleet-config-declaration.md** — no drift: its G66 member-session section describes behavior (modes, ledger rows, reset reasons), unchanged by the relocation.

Learnings artifact written to `.spur/run/be97dc82-f326-446d-ae76-2c581d042082-wrapup-learnings.md`:

# Wrapup learnings — run be97dc82

## 2026-09-26 — 0967 (G67 R1/R2: member session moved CLI → spur-app)

### Conventions / patterns

- ADR-021 extraction recipe: free functions that take `CliContext` become methods on a class behind a **structural deps object** (`MemberSessionDeps`: executors/env/getDb/warn + optional seams). The CLI satisfies it with one object literal; never pass `CliContext` into `packages/app` (wrong-direction dependency).
- Mutable loop-lifetime state threaded through ≥3 call sites → a class, not a mutable object literal: call sites read `session.reset('operator')` instead of `resetMemberSession(context, recipient, session, 'operator')`.
- Keep a **re-export of the moved public names** in the old module so base-revision imports and tests compile with zero edits (R5). Equivalence evidence = the 90 existing CLI tests passing unedited, not new assertions.
- A move is not a rewrite: doc comments carrying G66 R-references move verbatim — they are the WHY.
- New service tests: in-memory SQLite `getDb` + stub `MemberAgentProcess`, no `CliContext`, no spawned agent. 21 tests replaced a 545-line CLI-driven suite as the unit surface.
- Wrapup doc-sync pattern: design satellites get a dated `**Amendment (date, task):**` note + `related` id + `updated_at` bump; `03` gets a version bump and a current-topology clause; `00` stays untouched when the change enforces an existing ADR (ADR-021) instead of deciding anew; `04` index needs no edit when no satellite or CLI surface changed.

### Errors fixed / gotchas

- The `member-persistent-stdin-unwired` degrade branch is **unreachable in production** (all three persistent-capable shims — omp/pi/claude — wire the stdin argv), so testing it required adding an optional `sessionCapability` deps seam beyond the task's Design. Test-only degrade branches need an injection seam; mirror the existing `processFactory` precedent.
- Verify lenses pinned to a review-base commit rot: `git diff 872024cd2 -- apps/cli/tests is empty` was unsatisfiable because unrelated commits (`789e464de`, `aebde9a14`) touched that tree between review base and branch base. Diff the task's own delta (`git diff HEAD -- <path>`) instead (review finding F1).
- `--agent inline` cannot satisfy the pipeline review hop's `compareExecutorWith: implement` gate — implement and review share the host executor (F2). Run the pipeline with distinct executors when the gate matters.
- `MAX_CONSECUTIVE_FAILED_DRAINS` is re-exported for compatibility but has no in-repo consumer (F4) — accepted dead surface; don't add a consumer to justify it.
- Known flake: `agent-run-fleet` R3 times out at 5s under a full-suite run and passes in isolation — record it, don't chase it.
- Hashline-range replacements must re-include trailing link/reference lines: replacing `Boundary details:` + the following link line and ending the body at `Boundary details:` silently drops the link. Re-read after edit and restore.

### Deferred

- The loop-side extraction (~9 more symbols, `runAgentLoop` body) is sibling task 0968 under G67; the loop itself still lives in `apps/cli/src/commands/agent.ts` until then.

# Wrapup learnings — run adec4790

## 2026-09-27 — 0966 (F41: one guarded done/testing transition gate for CLI + server)

### Conventions / patterns

- The done/testing structural gate and the done-verdict gate belong once in `packages/app` (`task-transition.ts`); each transport supplies only what it owns — the CLI its lifecycle-adapter decision (backstop gate only when the adapter is absent), the server an always-on gate plus `runDir`. One implementation, byte-identical denial text.
- A resolver that must differ per caller takes an optional seam, not a fork: `loadSectionMatrix(embeddedSchemas?, bundledRoot?)` lets the CLI keep validating with its binary-embedded schemas while the server keeps its unvalidated load. Bun does **not** honour `/* c8 ignore */`, so a defence-in-depth branch (the compile-only "no bundled tree" throw) needs such a seam to be coverable at all.
- Verdict AC rows must be keyed `AC-N` (hyphen). `verify-answer-lint` resolves both `AC1` and `AC-1`, but `feature-check.rowMatchesScenario` only aliases `AC-${ordinal}`, so a bare ordinal credits **no** feature scenario and the feature's `verifying → done` gate denies with opaque `L4.scenario-unverified` findings.

### Errors fixed / gotchas

- Tick the task's Requirements/AC/Plan boxes **before** the test-stage proof digest is captured. `residual-scan`'s `unchecked-box` class is non-deferrable (`plugins/sp/scripts/residual-scan.ts:290`), so an un-ticked box folds verify PASS → PARTIAL; ticking it afterwards mutates the planning digest (Requirements/AC/Plan are digest-bound) and forces a full test → review → verify re-entry. Filed as 0983.
- `--persist-out` (WT-4a) fails closed on any run row whose inline two-file record is absent — a `feature-lifecycle` row created by `feature sync` has none by contract — and it copies no **evidence** artifacts, so `<wbs>-verdict.json` and friends die with the worktree while the merged corpus cites them. Symptom here: the wrap's metrics recorded `verdict: UNKNOWN` for a PASS task. Filed as 0979 / 0984; this run's artifacts were copied out by hand.
- A `--worktree` run's WT-4 FF-merge can be refused by base-ref movement alone (12 commits from other sessions in ~90 minutes). Retention is the contract; the recovery is a rebase whose generated-file overlaps (`docs/features/INDEX.md`, `packages/app/src/index.ts`) auto-merged cleanly — verify that with `git diff main..<branch> -- <file>` showing additions only.
- The wrap's `learnings-append` capture can land the *agent's narration* ("Let me read the task…") instead of its answer, and `.spur/run/<runId>-wrapup-learnings.md` then carries a preamble. Read the artifact before committing it.

### Deferred

- 0979 (persist-out must skip a record-less run row), 0983 (order the residual-sweep box check against the record-stage box flip), 0984 (persist worktree run evidence) carry the three harness repairs this run exposed.
Doc-evolve wrapup complete: 3 confirmed T3 drift findings repaired in the owning `docs/design/` satellites; `00_ADR`, `03_ARCHITECTURE`, `04_DESIGN` returned zero delta. No task/feature corpus written.

| # | Doc | Reality | Doc said | Trigger | Repair |
|---|---|---|---|---|---|
| 1 | `docs/design/planning-workflow-contracts.md` | `proof-input-fingerprint.ts` `DEFAULT_EXCLUDE_GLOBS`/task/feature section arrays at `:241/:335/:368`; `canonicalizeCheckboxMarkers` folds tick markers before hashing (0958 R3/R4) | anchors `:172/:249/:282`; no checkbox fact | T3 | re-anchored; added the canonicalization contract |
| 2 | `docs/design/feature-check-strict-ac-satisfaction.md` | matcher credits explicit embedded refs `(feature R<n>)`/`(covers: R<n>)`/`[R<n>]` against a scenario's leading `R<n>` label (0958 R1) | title + `AC-N` alias + trailing-parenthetical strip only | T3 | added the accepted forms; `related`/`updated_at` bumped |
| 3 | `docs/design/planning-record-contracts.md` | hard-fail at `apps/cli/src/commands/task.ts:1279-1300`; L4 accepts the same five key forms | `:1253-1277`; L4 row named only the `scenario` alias | T3 | re-anchored; added the key forms |

Zero-delta (commands run): `rg` over `00_ADR` (ADR-100/124 unaffected — bugfix restoring a contract, §6.1), `03_ARCHITECTURE` §20.2 (section set unchanged; exact shapes are owned by `04`, §6.4), `04_DESIGN` (pointers/titles unchanged, §4.5). Frontmatter parses on all three; anchors re-resolved. The pre-existing `plugins/sp/tests/skill-structure.test.ts` modification (0987) was left untouched.

Artifact written: `/Users/robin/xprojects/spur-new/.spur/run/35e4672b-c055-4b2d-b31c-0cb5f22a59ce-wrapup-learnings.md`

# Working learnings — wrapup batch `35e4672b-c055-4b2d-b31c-0cb5f22a59ce`

Tasks: `0958` — Fix verdict-row scenario crediting and proof-digest checkbox invalidation in the completion gate.
Evidence: task record `docs/tasks5/0958_fix-verdict-row-scenario-crediting-and-proof-digest-checkbox.md`; commits `6aec61858` (feat) and `b8c9f3f0b` (test pin + re-verify); drift repair in this wrapup.

## 2026-09-26 · 0958

### Conventions
- Put a done-gate prevention check in the last app-side step before certification — `spur task verdict --from-answer` — not in the plugin-side verify lint. `plugins/sp/scripts/*` may value-import only `node:*`/`bun:*` builtins and relative paths (`sp-plugin-standalone`), so a plugin lint cannot import `rowMatchesScenario`; a second copy of the matcher is the exact divergence the defect came from.
- Reuse the gate's own covering decision (`checkAcCoverage` → `taskCoversScenario`) and the same matcher (`rowMatchesScenario`) in the prevention check, so check and gate cannot disagree.
- Scope a new failure mode to covering tasks only; task-local rows must stay unaffected (the 0956 R3 trap).
- Canonicalize only the checkbox *marker*. List bullets, non-checkbox indentation, and checkbox ordering stay spec content.
- Only the three explicit, delimited embedded reference forms are accepted: `(feature R<n>)`, `(covers: R<n>)`, `[R<n>]`. `(covers: …)` is already the corpus's task-AC → feature-scenario binding syntax (`COVERS_RE`).

### Errors fixed
- **Defect A — under-credit.** The done gate credited only normalized-title and `AC-<n>` alias matches, so rows keyed `Req2 (feature R3) — …` matched no scenario; three tasks reached `done` and the feature still could not close. Fix: credit a row carrying an explicit embedded reference against the scenario's leading `R<n>` label, evaluated over the raw id.
- **Defect B — over-invalidate.** Ticking a `Requirements`/`AC` checkbox is the pipeline's sanctioned record step, but the marker is part of the hashed section body, so a more-verified task looked less-certified and forced a manual re-capture + verdict proof-block re-bind. Fix: `canonicalizeCheckboxMarkers` folds every `-`/`*`/`+` marker at any indentation to `- [x]` before hashing; item text still moves the digest.
- Prevention message made self-describing: name the first 5 offending row ids plus `(+N more)` and list all accepted key forms, so the repair is derivable from the finding alone.

### Patterns
- Two mirror-image defects from one run: one path under-credits valid evidence, the other over-invalidates it. Diagnose both together — the manual workaround is the reproduction.
- Enumeration parity: `indexScenarioAliases` must mirror `parseFeature` (count `Scenario Outline:` entries, skip `"""` doc-strings in parser line order) so certify-time `AC-<n>` ordinals match the gate.
- A one-time digest-value change is acceptable when the digest is per-run state, not a persisted cross-version contract — document the compatibility note beside the helper so a live run spanning the upgrade is diagnosable, not mysterious.

### Gotchas
- The embedded-reference branch must run over the **raw** row id: `bodyStripped` strips the trailing parenthetical that carries `(feature R3)`, so evaluating after that strip silently misses it.
- Do not fix a false invalidation by moving the pipeline bracket. `task-pipeline.yaml`'s capture point and the `test-recheck` re-capture stay as-is; changing the YAML re-opens the digest/definition binding for every project.
- Revise a closed Q&A decision in place when the original is not implementable: "prevention in the lint" was replaced by "prevention in `task verdict`", with the plugin-standalone reason recorded rather than shipping a duplicate matcher.

## 2026-09-27 · 0958

### Conventions
- Pin the invariance you claim: AC5 asserted the checkbox digest only for `Requirements`; the review flagged the `Acceptance Criteria` half as mechanism-only, and the follow-up added the AC-section digest assertion. Test the section, not just the shared helper.
- Re-resolve line anchors at wrap-up. The owning satellite cited `apps/cli/src/commands/task.ts:1253-1277` while the shipped hard-fail sits at `:1279-1300`, and `proof-input-fingerprint.ts` anchors `:172/:249/:282` were stale (actual `:241/:335/:368`). Line citations drift as source moves.
- An existing verb gaining a failure mode updates its owning `04` satellite and needs no new-noun/verb consent. An unchanged index pointer (`04_DESIGN.md`) needs no ceremonial edit (§4.5).
- Verify-pass evidence discipline: run the scoped suites fresh (`26 / 129 / 190` pass), re-resolve every anchor in current source, and prove the delta with `git diff --numstat` plus mtimes.

### Errors fixed
- Task-file section wipe during a multi-pass run: `Requirements`/`AC`/`Plan` were restored from HEAD with ticks and `Solution` recovered; the review re-verified the restored text byte-identical to HEAD modulo tick flips.
- Doc drift left by 0958: `docs/design/planning-workflow-contracts.md` lacked the checkbox-canonicalization fact and carried stale anchors; `docs/design/feature-check-strict-ac-satisfaction.md` lacked the embedded-ref forms; `docs/design/planning-record-contracts.md` line 104 named only the `scenario` alias while line 51 already listed all five accepted forms. Repaired in this wrapup (satellites only; no corpus writes).

### Patterns
- Advisory P4 findings are accept-or-fold: fold the cheap correctness one (the AC-section test), leave the locality and presentation duplicates as named follow-ups.
- A wrap-up drift repair is a focused §7 check: fix the defective owner, report zero-delta elsewhere (no ADR — a bugfix restoring an existing contract passes §6.1), and never touch task/feature corpus.

### Gotchas
- The CLI re-implements the bounded first-5 row summary instead of exporting the private `summarizeRowIds` — two copies of one presentation rule can drift (P4 #1).
- `readFeatureAcBody` is a third copy of the `<id>_*.md` feature-resolution scan (also `task-service.resolveFeatureAcBody` and the CLI's `isFeatureFile`); fold into one shared helper if the shape ever changes (P4 #2).
- A stale vendored `inline-run-setup.ts` lacking `--fingerprint` was a provenance defect owned by `0960`, not `0958` — do not fix a sibling owner's defect inside the current task.
Drift repaired and verified. `docs/03_ARCHITECTURE.md` §20.3 and `docs/design/workflow-composition-contract.md:14` were the only T3-stale owners of 0983's verify→record move; `00_ADR` and `04_DESIGN` returned zero delta (§6.1 / §4.5). No task/feature corpus touched. Two files modified (uncommitted):

| # | Doc | Doc said | Repair |
|---|---|---|---|
| 1 | `docs/03_ARCHITECTURE.md` §20.3 | scan "runs inside `verify` … downgrades PASS to PARTIAL onto the bounded `verify → test-fix` loop" | record-stage order + fail-closed `record → done` guard; version 1.57.0→1.58.0 |
| 2 | `docs/design/workflow-composition-contract.md:14` | "observe-only in-`verify` scan" | "inside `record`, after the verdict-proven box flips (task 0983)"; `updated_at` bumped |

Verification: stale-phrasing `rg` sweep now returns NONE across the four targets; frontmatter parses and matches §4.1/§6.4/§6.5; `bun run link-check` OK; `adr-supersession.test.ts` 7/0. Artifact written to `/Users/robin/xprojects/spur-new/.spur/run/2cfac826-47c9-42b3-8ad8-da4dbb3fb99c-wrapup-learnings.md`.

Doc-evolve wrapup complete: 2 confirmed T3 drift findings repaired in the owning `03` and `docs/design/` files; `00_ADR` and `04_DESIGN` returned zero delta. No task/feature corpus written.

| # | Doc | Reality | Doc said | Trigger | Repair |
|---|---|---|---|---|---|
| 1 | `docs/03_ARCHITECTURE.md` §20.3 | 0983 moved `residual-scan scan\|fold` into `record`, after `spur task record` flips the verdict-proven R/AC boxes and before the `record → done` guard; a blocking residual downgrades PASS→PARTIAL so the guard fails closed into `record → failed` (`config/workflows/task-pipeline.yaml:804`/`:816`) | "runs inside `verify` after the digest bracket … downgrades PASS to PARTIAL onto the existing bounded `verify → test-fix` loop" | T3 | replaced with the record-stage order and the fail-closed done guard; version `1.57.0` → `1.58.0` (§4.3) |
| 2 | `docs/design/workflow-composition-contract.md:14` | scan runs inside `record`, post-flip (0983) | "Residual completeness shipped as an observe-only in-`verify` scan" | T3 | reworded to "inside `record`, after the verdict-proven box flips (task 0983)"; `updated_at` `2026-09-24` → `2026-09-27` |

Zero-delta (checks run): `rg` stale-phrasing sweep (`runs inside \`verify\`|in-\`verify\` scan`) across `00_ADR`, `03_ARCHITECTURE`, `04_DESIGN`, `docs/design/` → NONE after repair; `00_ADR` ADR-071 note and ADR-076 history still accurate (a bugfix restoring an existing contract does not justify an ADR entry, §6.1); `04_DESIGN` index pointer unchanged and resolves (§4.5); `docs/design/task-residual-sweep.md` already updated by 0983 (rule owner). Frontmatter parses on both edited files and `owns`/`authority`/`edit_rules` match §4.1 and §6.4/§6.5; `bun run link-check` OK; `repo-wide-tests/adr-supersession.test.ts` 7 pass / 0 fail; no test pins the repaired doc text.

Artifact written: `/Users/robin/xprojects/spur-new/.spur/run/2cfac826-47c9-42b3-8ad8-da4dbb3fb99c-wrapup-learnings.md`

# Working learnings — wrapup batch `2cfac826-47c9-42b3-8ad8-da4dbb3fb99c`

Tasks: `0983` — Order the residual-sweep box check against the record-stage box flip.
Evidence: task record `docs/tasks5/0983_order-the-residual-sweep-box-check-against-the-record-stage-.md`; commit `8e5509611` (feat); drift repair in this wrapup.

## 2026-09-27 · 0983

### Conventions
- A pipeline action that mutates the task file must be ordered after `spur task record` flips the verdict-proven boxes and before the `record → done` guard. The scan then reads the actual post-record file and the completion guard stays closed (fail-closed), instead of folding on boxes no stage has ticked yet.
- Fix an ordering defect by re-ordering, not by re-classifying. `findUncheckedBoxes` and the blocking classification stay unchanged; no duplicate proof matcher and no section-wide exemption were added.
- Record-time box flips must not invalidate the registered proof. This task depends on 0958's checkbox-canonical proof fingerprint; the sweep only adds confined `.spur/run/` writes.
- A post-downgrade re-record (R5) must be a soft step (exit 0) so the failed state still renders its recovery report; a hard failure would bypass the report. `--transition testing` is an idempotent no-op when already `testing`.
- Update the rule-owner satellite in the same task as the behavior change (T3), and sweep every doc that names the moved location — not just the owner.

### Errors fixed
- **0967 run deadlock.** `verify`'s residual sweep folded `PASS` → `PARTIAL` with `blocking=13 deferrable=0` — 5 Requirement, 2 AC and 6 Plan unchecked boxes — making the `record → done` guard (`jq -r .verdict … == "PASS"`) unreachable on every pass. Root cause: the fold ran before the only component that flips those boxes (`flipVerifiedCheckboxes`, inside `record`). Fix: move the existing `scan|fold` action from `verify` to `record`.
- **Second-order digest cost (measured).** The Requirement/AC/Plan boxes are inside the proof-input scope: the certified digest moved `sha256:ac78bd41…` → `sha256:d5a73aa2…` from box flips alone, invalidating the gate receipt and forcing a 4m45s gate re-run plus a manual re-capture. `## Review` / `## Testing` / `## Solution` writes do **not** move the digest.
- **Hand-certification recovery** (tick 13 boxes via `spur task update --section`, re-capture with `inline-run-setup.ts --fingerprint`, re-run `bun run spur-check`, re-run `residual-scan scan|fold`, re-bind the verdict) cost ~4m45s of extra gate time — prevention is the ordering fix.
- **Doc drift left by 0983 (repaired in this wrapup).** The design satellite was updated but `docs/03_ARCHITECTURE.md` §20.3 still said the scan "runs inside `verify`", and `docs/design/workflow-composition-contract.md:14` still said "observe-only in-`verify` scan".

### Patterns
- Mirror-surface parity: a pipeline-scope fix must file a follow-up for the standalone surface. `/sp:dev-verify` and `/sp:dev-verifyall` still ran `scan|fold` before `spur task record` and carried the identical defect until 0987; the follow-up pins the ordering with a regression test on both surfaces.
- Plan boxes are **not** record-owned — `task record` flips only verdict-proven R/AC boxes. An unfinished Plan box is genuine unfinished work and must stay a blocker; only the re-order removes the false positive.
- A behavior move invalidates *descriptions of the location*, not just the owning satellite. Grep the moved mechanism's name across `00`/`03`/`04`/`docs/design/` and repair every stale location claim (here: two sites, §7.2 automatic repair).

### Gotchas
- `findUncheckedBoxes` scans the **whole** task file with no section exemption (`plugins/sp/scripts/residual-scan.ts:221`/`:336`), and the deferral exemption deliberately excludes `unchecked-box` (`:290`) — an unchecked box can never be deferred by `residual-deferrals.json`. Do not "fix" this by adding a section exemption; that would let real unfinished work through.
- `jq -r .verdict` on a valid-JSON artifact missing the field yields literal `null`, which passes `-n` and `!= PASS`, triggering a spurious re-record. Harmless (record is idempotent, soft exit 0) because verify-answer-lint enforces `.verdict` on every real artifact.
- The pre-record standalone order was initially blessed by the rule-owner doc; the review required explicitly unblessing it. The satellite's `scan`/`fold` rows (`docs/design/task-residual-sweep.md:65-66`) now name the post-record order and follow-up 0987, and the re-review disposition records "tracked by follow-up 0987, not blessed here" — so the doc cannot be read as sanctioning the defect.
- Line citations drift: the re-review re-anchored `task-pipeline.yaml:800` (sweep), `:809` (R5 soft re-record), `:1161-1177` (done guard); the R5 command itself resolves at `:816`, not the Review's `:820`. Re-resolve anchors at wrap-up rather than trusting recorded numbers.
Doc-evolve wrapup done. Batch `98783ca9` = task **0980** (record-stage transition orphaning lifecycle runs).

**Drift repaired (4 files, docs-only, T3 + §6.4):**

| # | Doc | Drift | Repair |
|---|---|---|---|
| 1 | `docs/design/planning-record-contracts.md:52` | owner of the `task record` surface; flag column omitted `--no-lifecycle` | added flag + semantics clause citing ADR-050 |
| 2 | `docs/design/workflow-shell-ownership.md:232` | pinned pre-0980 `record:onEnter:1` command | appended `--no-lifecycle`; `updated_at` → 2026-09-27 |
| 3 | `docs/design/planning-workflow-contracts.md:76` | "lifecycle guards apply identically" — false for a suppressed hop | reworded: structural guards, `--no-lifecycle` suppression, inline `--as <target>` gate |
| 4 | `docs/03_ARCHITECTURE.md` §20.2 | no invariant for the relocated guard | added it (ADR-050; 0980); version `1.58.0` → `1.59.0` |

**Zero-delta:** `00_ADR.md` — ADR-050 already owns "`--no-lifecycle` suppresses only lifecycle run records, never structural checks"; a contract-restoring fix needs no ADR (§6.1). `04_DESIGN.md` — pointers unchanged and resolving (§4.5).

**Reported, not patched** (outside 0980's obligation — stale snapshots need a current-vs-historical decision, not a one-row touch-up):
- `docs/design/e2e-workflow-for-system-development.md` — row 22 missing the flag **and** row 21 already stale (`--fix all` vs shipped `--fix none`).
- `docs/design/rd3-migration-design.md` — dated accepted snapshot; §6 still says `record` is `spur task update --section` (superseded by 0108).
- `docs/help2/task.md` — external help, not parity-tested; record usage line omits the flag.
- `planning-record-contracts.md` `spur task update` row — omits the pre-existing `--no-lifecycle` (predates 0980).

**Verification:** `help-doc-parity.test.ts` 2/0, `consistency.test.ts` 3/0, `bun run link-check` OK. No task/feature corpus written (`git status` = 4 doc files).

Artifact: `/Users/robin/xprojects/spur-new/.spur/run/98783ca9-e55f-4e84-83ac-0e8500404af1-wrapup-learnings.md`

# Working learnings — wrapup batch `98783ca9-e55f-4e84-83ac-0e8500404af1`

Tasks: `0980` — Lifecycle runs created by a record-stage transition must reach a terminal status.
Evidence: task record `docs/tasks5/0980_lifecycle-runs-created-by-a-record-stage-transition-must-rea.md`; commit `67096d060` (feat), re-verify `0551d7357`; drift repair performed in this wrapup.

## 2026-09-27 · 0980

### Conventions
- **Every pipeline status hop must suppress the nested lifecycle run.** The pipeline run *is* the lifecycle record, so each hop passes `--no-lifecycle`: `implement:onEnter:1` (`config/workflows/task-pipeline.yaml:317`, pre-existing), `done:onEnter:0` (`:836`, pre-existing), and now `record:onEnter:1` (`:773`) plus the post-downgrade re-record (`:816`). A hop that omits it spawns a nested `task-lifecycle` run that outlives the pipeline as a `running` orphan.
- **When the lifecycle FSM is suppressed, relocate the structural guard — never drop it.** ADR-050 is the law: "`--no-lifecycle` suppresses only lifecycle run records, never structural checks". Without the FSM its target-aware `spur task check --as <target>` YAML guard would be silently lost, so the caller injects the same inline `TaskCheckService` gate `task update` uses (task 0130 backstop).
- **Reuse the sibling seam before inventing one.** Both pieces already existed for `task update`: the suppression parameter on `makeService(context, folder, noLifecycle)` and the inline gate construction. 0980 wired the same two pieces into `record`; it added no new mechanism.
- **Keep standalone behavior as the default.** The flag defaults off, so standalone `task record` keeps its lifecycle adapter and its FSM-owned guard (R2). Suppression is opt-in and pipeline-only.
- **Extract the shared denial path rather than duplicating the message.** `runTransitionCheckGate` (`packages/app/src/services/task-transition.ts:106`) now serves `transitionTaskGuarded` and `TaskService.record`; the body moved verbatim, so the `task update` path is behavior-preserving and the 0808 R3 denial wording (`--as <status>` + listed error findings) has exactly one definition.
- **Match the adapter guard's timing, not a convenient one.** The injected gate runs *after* the section writes and *before* the status write, and only on a real status change into `testing`/`done` — because the matrix counts record's own Testing/Solution output as required at the target status, so a pre-record check would deny on placeholders that record is about to fill. A same-status re-record skips the gate, matching `requestTransition` never firing.
- **Document a new public flag in the gate-checked help surface.** `docs/help/cmd_task.md:260` is parity-tested against the live commander tree (`apps/cli/tests/help-doc-parity.test.ts`); a flag added to the command without that row fails the gate.
- **Sweep every doc that names the changed mechanism, not just the owner.** A CLI-flag + pipeline-arg change invalidates the owning surface satellite *and* every doc that pins the old command string or the old behavior claim.

### Errors fixed
- **Orphaned lifecycle runs (the defect).** After the 0965 run the worktree DB held two `running` lifecycle runs with zero child rows (`action_runs`/`phase_runs` = 0) and empty `task_run_links`; both had to be finalized by hand (`--close --status failed --reason interrupted`) before WT-4a provenance persistence could run. The record-less rows also triggered the `persist-out` ENOENT (0979). Root cause: `task record --transition testing` built a lifecycle FSM and spawned a nested `task-lifecycle` run, while the later `task update done --no-lifecycle` deliberately bypassed lifecycle bookkeeping — so nothing ever closed the nested run.
- **Recurrence of an already-required invariant.** Task 0622 R2 (feature D3) already required lifecycle workflows to reach a terminal state and stop orphan accumulation; two fresh orphans in one run is that requirement recurring, which is why 0980 is P1 rather than a new feature.
- **Drift left by 0980 (repaired in this wrapup).** The T3 obligation was unmet: `docs/design/planning-record-contracts.md:52` — the owner of the `task record` surface — omitted `--no-lifecycle` from the record row; `docs/design/workflow-shell-ownership.md:232` still pinned the old `record:onEnter:1` command; `docs/design/planning-workflow-contracts.md:76` still claimed "the lifecycle guards apply identically"; `docs/03_ARCHITECTURE.md` §20.2 lacked the relocated-guard invariant.

### Patterns
- **Symptom location ≠ cause location.** The orphans were *observed* after `done`, but the *creator* was the earlier `record` hop. Trace the whole pipeline sequence; the last hop is rarely the culprit.
- **"The flag exists on a sibling verb" is the cheapest fix.** `task update` already had `--no-lifecycle` and already had the inline-gate backstop; 0980 was largely a wiring task. Check the sibling implementation before designing anything.
- **A refine pass can narrow scope materially — respect it.** A `running` lifecycle row is *expected* while the task genuinely sits at `testing`; only a row still running after the pipeline's later `done` transition is the defect. Likewise a feature-lifecycle row may legitimately stay running while its feature is nonterminal — explicitly out of scope.
- **A split test suite is legitimate when each layer owns a different fact.** Status assertions live in the CLI suite (`apps/cli/tests/commands/task.test.ts:2191`); lifecycle-row assertions live in the service suite through a real sqlite adapter (`packages/app/tests/services/task-record.test.ts:1548`/`:1579`/`:1666`), with a cross-reference comment instead of duplicating either. Combined coverage satisfies R3.
- **Pin YAML args with assertions so the pipeline cannot silently lose the flag.** `plugins/sp/tests/task-pipeline-resilience.test.ts:265` and `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:408` assert the record args; without them a future YAML edit drops `--no-lifecycle` and re-opens the orphan.
- **A doc the `04` index labels "proposal" is not the current-surface owner.** `docs/design/e2e-workflow-for-system-development.md` row 21 still says `/sp:dev-verify --auto --fix all` while the shipped YAML says `--fix none` (task 0703) — so it is a stale snapshot. Patch the maintained owners; file the snapshot as its own drift item rather than partially touching one row and leaving the neighbouring row lying.

### Gotchas
- **A "bookkeeping" verb can silently build an engine.** `spur task record --transition` originally exposed no `--no-lifecycle` equivalent, so the FSM's own transition verb was the orphan creator. Audit verbs that look read-only for hidden engine construction.
- **The orphan signature is child-row count, not run status.** A lifecycle row left `running` with `action_runs`/`phase_runs` = 0 and empty `task_run_links` means no action ever ran — a record-less orphan. Checking only the status column will not distinguish it from a legitimately in-flight run.
- **`--no-lifecycle --transition done` probes the gate once, for `done`.** The intermediate auto-walk hop to `testing` is not separately probed. No material loss (the `done` set is a superset of `testing`'s: Solution + Testing + Review), and the pipeline's done hop uses `task update`, not record. Recorded as P4 advisory, not fixed.
- **Pre-existing sibling gap (P4, still open).** When the lifecycle adapter is unavailable for a reason *other* than the flag, `record` still loses the guard silently, whereas the `update` path warns and gates inline. 0980 fixed the flag path only; the unavailable-adapter path remains a follow-up candidate.
- **The inline gate construction is duplicated (~10 lines)** between the update and record actions (`apps/cli/src/commands/task.ts:603-616` vs `:1204-1216`). A `makeInlineCheckGate(context)` helper would collapse it. Advisory only.
- **The pipeline YAML was not executed end-to-end this run.** Coverage is at the CLI, service, and YAML-assertion layers. Do not claim an end-to-end YAML run that was not performed.
- **`docs/help2/task.md` drifts silently.** It is a hand-authored external help set *not* covered by `help-doc-parity.test.ts` (which covers only `docs/help/cmd_*.md`); its `task record` usage line still omits `--no-lifecycle`. The gate-checked surface is correct; the uncovered mirror is not.

## Wrapup drift repair (doc-evolve, §5 T3 + §6.4)

Classified 0980 as **T3** (CLI flag + non-UI behavior change) with no T1: ADR-050 already owns the `--no-lifecycle` invariant, so 0980 restores/extends an existing contract and §6.1 forbids a new ADR or amendment.

| # | Doc | Reality (0980) | Doc said | Repair |
| --- | --- | --- | --- | --- |
| 1 | `docs/design/planning-record-contracts.md:52` | `task record` gained `--no-lifecycle`; the target-aware structural gate still runs inline | record row's flag column omitted the flag; no suppression semantics | added `--no-lifecycle` to the flag column + a semantics clause citing ADR-050 |
| 2 | `docs/design/workflow-shell-ownership.md:232` | task-pipeline `record:onEnter:1` args now `… --transition testing --no-lifecycle` (`task-pipeline.yaml:773`) | pinned the pre-0980 command without the flag | appended `--no-lifecycle`; `updated_at` `2026-09-12` → `2026-09-27` |
| 3 | `docs/design/planning-workflow-contracts.md:76` | suppression is per-hop; the guard is relocated inline, not dropped | "so the lifecycle guards apply identically" | reworded to structural guards + `--no-lifecycle` suppression with the inline `--as <target>` gate |
| 4 | `docs/03_ARCHITECTURE.md` §20.2 (`:877`) | a suppressed hop still runs the target-aware structural gate inline | no such invariant recorded | added the relocated-guard invariant (ADR-050; 0980); version `1.58.0` → `1.59.0` |

**Zero-delta (checks run):** `docs/00_ADR.md` — ADR-050's "suppresses only lifecycle run records, never structural checks" already covers the new flag, and a contract-restoring fix needs no ADR entry (§6.1); `docs/04_DESIGN.md` — index pointers/titles unchanged and resolve, so no ceremonial edit (§4.5). Stale-phrasing sweep (`lifecycle guards apply identically`, record-command sweep) leaves no current-owner claim of the old behavior.

**Reported, deliberately not patched (out of the T3 obligation for 0980):**
- `docs/design/e2e-workflow-for-system-development.md` (04-index-labeled "proposal"): row 22 missing `--no-lifecycle` *and* row 21 already stale (`--fix all` vs shipped `--fix none`) → needs a current-vs-historical decision, not a partial patch.
- `docs/design/rd3-migration-design.md` (dated `status: accepted`, 2026-06-12): §6 still describes `record` as `spur task update --section`, superseded by 0108 — an already-superseded snapshot.
- `docs/help2/task.md`: hand-authored external help, not parity-tested; record usage line omits `--no-lifecycle`.
- `docs/design/planning-record-contracts.md` `spur task update` row: omits the pre-existing `--no-lifecycle` (same defect class, predates 0980).

**Verification:** `help-doc-parity.test.ts` 2 pass / 0 fail (flag consistent between the commander tree and `docs/help/cmd_task.md:260`); `consistency.test.ts` 3 pass / 0 fail (includes the `planning-record-contracts.md` surface check); `bun run link-check` OK; frontmatter parses and `owns`/`authority`/`edit_rules` match §4.1 and §6.4/§6.5. Docs-only diff: 4 files, 12 insertions / 7 deletions; no task/feature corpus written.

Artifact written to `/Users/robin/xprojects/spur-new/.spur/run/98783ca9-e55f-4e84-83ac-0e8500404af1-wrapup-learnings.md`.
## Drift report — 2026-09-27

**Checks run:** 8 (§7 items) · **Findings:** 1 · **Repaired:** 1

| # | Doc | Reality says | Doc said | Authority | Trigger | Repair |
|---|-----|--------------|----------|-----------|---------|--------|
| 1 | `docs/design/planning-record-contracts.md:52` (`spur task record` row) | 0984 scoped the record no-match warning to tasks covering ≥1 feature scenario, via the shared `taskCoversAnyFeatureScenario` matcher (parity with `task verdict` + `L4.verdict-rows-match-no-scenario`) | Row documented flags/transition behavior only — the changed warning contract was absent; the commit synced only the plugin reference | `04` satellite (§4.1) | T3 | Appended the scope clause + 0984 attribution to the row |

**Zero-finding checks (with the command that produced zero):**

- **00_ADR** — `rg -n "record-missing|cited-symlink|persistWorktreeRuns" docs/00_ADR.md` → no delta. 0984 is a bugfix restoring/extending an existing contract; §6.1 excludes it from T1. ADR-127 (`--mode parallel` isolation/integration) is not contradicted.
- **03_ARCHITECTURE** — §29's three batch bullets (per-task tree, rebase-then-ff, one corpus sync/batch) all still true; §29 explicitly defers the driver contract to `execution-batch.md`. Not defective → no §7.2 repair.
- **04_DESIGN index** — no satellite added/moved; index facts unchanged (T9 not triggered).
- **Plugin reference** — `git show fd0a81872 -- plugins/sp/skills/spur-dev/references/execution-batch.md` → the persist-out skip vocabulary (`cited-directory|symlink|non-file`) *was* synced in-commit. Owner per ADR-065 / ADR-127 Detail.
- **CLI surface** — `rg -n "\.command\('" apps/cli/src/commands/` vs `rg -n '^#### \`spur ' docs/design/` → no verb/flag added by 0984 (the repeatable `--task-file` is on a plugin script, not a `spur` noun).
- **contract-verify (§4.3)** — `00`/`03`/`04` `owns`/`authority`/`edit_rules`/`sync` match §4.1 rows; `updated_at: 2026-09-27` is current (their last commits are 09-27/28).
- **AGENTS.md doc map vs §4.1** — matches in meaning (§4.4 satisfied).
- **Feature status** — `docs/features/INDEX.md` spot-checked; 0984's H1 row is `done`, consistent.

**Changed:** `docs/design/planning-record-contracts.md` (uncommitted). No task/feature corpus written.

---

# Wrapup learnings — 2026-09-27

Task set: **0984** (feature H1). Doc-sync scope: `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/*`.

## 0984 — Persist worktree run evidence so merged task files carry no dangling `.spur/run` anchors

### Conventions

- **One scope predicate per diagnostic.** A finding that exists on several surfaces must share a single scope helper. `taskCoversAnyFeatureScenario(taskAc, featureAc)` (exported from `packages/app/src/services/feature-check.ts`) now backs `spur task record`'s no-match warning, `spur task verdict`'s gap error, and the `L4.verdict-rows-match-no-scenario` feature-done-gate finding — three surfaces, one predicate.
- **A verb's owning contract row is the T3 target.** A non-UI behavior change to `spur <noun> <verb>` must be synced in that verb's row in the owning `docs/design/` satellite, not only in the plugin reference that consumes it. 0984's commit synced `plugins/sp/skills/spur-dev/references/execution-batch.md` but missed `docs/design/planning-record-contracts.md`; wrapup repaired the `spur task record` row.
- **A plugin-only script's envelope is owned by the plugin reference.** The `persistWorktreeRuns` output vocabulary lives in `plugins/sp/skills/spur-dev/references/execution-batch.md` (ADR-065; ADR-127 Detail pointer) — do not duplicate it into `docs/04_DESIGN.md` or a `docs/design/` satellite.
- **Bugfix ≠ ADR.** Restoring/extending an existing contract (warning-scope parity) is excluded from `00_ADR.md` by §6.1; no ADR amendment was warranted.

### Errors fixed

- `spur task record` warned "rows matching no scenario of this feature" for **task-local** tasks, whose rows are legitimately not scenario-keyed. Now gated on `taskCoversAnyFeatureScenario(taskAc, ac)`: a covering task with `newRows > 0` and `newKeys === 0` warns; a task-local task never does.
- Citation classification collapsed every non-regular-file citation into `cited-directory:<name>`. Now labelled by the real kind: `cited-directory:` / `cited-symlink:` / `cited-non-file:`.
- A known bookkeeping lifecycle row (`task-lifecycle` / `feature-lifecycle`) with **no** two-file record aborted persist-out. Now reported as `skipped[{id, reason:'record-missing:<file>'}]` while the inserted DB row still counts in `persisted`; a missing *task-pipeline* record stays fatal (green-run evidence guarantee).
- Duplicated gate logic (`summarizeRowIds`, AC-body read, scenario-coverage check) existed across the CLI, `feature-check.ts`, and `task-service.ts`. Extracted to shared exports (`summarizeRowIds`, `readFeatureAcBody`, `taskCoversAnyFeatureScenario`), re-exported from `packages/app/src/index.ts`.

### Patterns

- **Persist-out copy-set contract (0984 R1–R4).** `persistWorktreeRuns({ taskFiles })`: every literal `.spur/run/<file>` citation in the merged task files must resolve in the invoking tree after the call — copied when absent, idempotent when byte-identical, **refused (throws, zero writes, worktree retained → WT-5) when divergent**. Missing in both trees, an unreadable task file, or a citation set over `MAX_CITED_RUN_FILES = 64` also throws with zero writes performed.
- **Citation extraction is deliberately permissive; classification is strict.** `RUN_CITATION_RE` keeps template metachars (`* … { } < > ? ,`) attached so abbreviated/glob references are classified non-literal rather than truncating into a phantom filename (`fadca099-` out of `fadca099-…-wrapup-learnings.md`); a negative lookbehind drops root-qualified paths (`knowledge-kit/.spur/run/…`, `/abs/…`, `~/.spur/run/…`) because another project's evidence is neither owned nor losable.
- **Generated twin must be regenerated.** `plugins/sp/lib/inline-run.generated.mjs` is emitted from the app service — a source change without the twin drifts the bundled plugin.
- **Feature corpus regeneration is a tool call.** Stale `## Tasks` blocks in F96 / H1 / F91 / D3 were refreshed with `spur feature refresh --feature`, never hand-edited.

### Gotchas

- `newKeys.length === 0` is **not** the warning condition on its own; the task must also cover at least one linked-feature scenario. Scope is the whole point of the fix.
- Trailing sentence punctuation after a citation is prose, not a filename: `… .spur/run/x.json.` must not become a phantom `x.json.` (fatal, blocks teardown), and `… .spur/run/x.json, …` must not be dropped as non-literal.
- Divergent target record bytes are never overwritten — `record-conflict:<file>` is a skip, not a merge.
- Doc-evolve judgment: a doc merely **silent** about new behavior is not drift, but a verb's own contract row is a §5 T3 obligation — omitting a changed behavior from the verb's owning row is the drift (the 0980 `--no-lifecycle` precedent).
Updated ADR-003 and the architecture and gate contracts; the `04` index already points to the right satellite. `git diff --check` passed. Learnings saved to [the run-scoped artifact](</Users/robin/xprojects/spur-new/.spur/run/bd191503-9713-4e36-8d8e-6252f4dd10ef-wrapup-learnings.md>).

# Working learnings

## 2026-09-26 — WBS 0973

- Bun workspace typecheck filtering does not cover standalone TypeScript trees. Give each tree its own strict `tsconfig.json` extending the shared base, then include it in the root `typecheck` command.
- In TypeScript 6, `paths` can resolve relative to the config directory without `baseUrl`; adding `baseUrl` triggers the TS5101 deprecation error.
- For a plugin's type-only reference to an app facade, a local `paths` mapping resolves types without linking the app package or adding a runtime dependency. Keep the plugin standalone and avoid importing engine internals when a locally narrowed literal union suffices.
- `noUncheckedIndexedAccess` fixes are usually explicit guards, optional access, or a fallback for proven-present values. Prefer iteration over entries when indexing is only used to read an array element; type tuple-producing map callbacks explicitly.
- Apply Bun test timeouts to individual `test(...)` calls. The `describe(...)` type accepts only a label and callback, so a third block-level timeout argument is not type-supported; runtime behavior was not confirmed in this task.
- Type-only path corrections do not change runtime loading. Preserve that boundary and verify with the standalone contract and behavior tests.

## 2026-09-27 — WBS 0973

- Use canonical `R1…` requirement and `AC1…` acceptance identities when recording task verdicts; descriptive labels and bare checkboxes are not stable record identities.

## 2026-09-28 — WBS 0973

- When changing `plugins/sp/scripts/*.ts`, regenerate committed `.mjs` twins with `bun run build:scripts`; do not hand-edit generated twins. Type-only edits may leave them unchanged, but the contract check determines parity.
- Include plugin tests in the strict plugin TypeScript config: stale test contracts exposed real type errors, and test files are part of the shipped repository gate.
Doc-evolve wrapup done. Batch resolved to task **0968** (feature G67, dependency 0967).

## Drift report — 2026-09-28

Checks run: 8 (§7 items) · Findings: 2 · Repairs: 2 files

| # | Doc | Reality says | Doc says | Authority | Trigger | Repair |
|---|-----|--------------|----------|-----------|---------|--------|
| 1 | `docs/03_ARCHITECTURE.md:553` | `runAgentLoopCore` (`packages/app/src/services/agent-loop-service.ts`) constructs/drives `MemberSession`; CLI binds `AgentLoopDeps` and delegates | "the CLI's `agent loop` constructs it over a structural deps seam and drives mode resolution, resets and resume-id capture" | 03 (§6.4) | T9 | mechanism replaced in place; `version 1.60.0 → 1.61.0` |
| 2 | `docs/design/session-pinned-dispatch.md` | loop core + `MemberSession` construction moved to the app service | 0967 amendment placed construction in the CLI's `runAgentLoop`; `updated_at: 2026-09-26`; `related` lacked 0968 | satellite (§6.5) | T9 | `updated_at → 2026-09-28`, `related += "0968"`, appended dated 0968 amendment superseding the 0967 wording |

Zero-finding checks (with the command that produced zero): `docs/04_DESIGN.md` index pointer unchanged (same slug, `rg` on 04 for agent/loop) · `docs/00_ADR.md` no entry (ADR-021 already governs — `rg "ADR-021" docs/00_ADR.md`) · satellite §1 problem-measurement snapshot left as dated history per §7.2 · existing `project-switcher.md#fleet-ownership-and-dispatch-boundaries-g62` anchor still resolves · referenced symbols exist (`rg "export function runAgentLoopCore"`) · `bun run link-check` OK.

Evidence: `git show --name-only 0eaad428a` — 0968 touched no doc but its task file, so the T3/T9 obligation was unmet at implementation time; the run's `drift-probe.json` flagged `apps/cli/src/commands/agent.ts` as a doc-owned surface 19×. No task/feature corpus written; no constitution edit (§6.8 not authorized). Artifact written to `.spur/run/94c2840b-a783-4786-8dce-95d708d97cd8-wrapup-learnings.md` (capture-shape validator: PASS).

# Wrapup Learnings — run 94c2840b (task 0968 · feature G67)

## 2026-09-28 · Task 0968 — Move the self-draining agent loop out of the agent CLI into a spur-app loop service

### Conventions

- **Pure move means verbatim.** Bodies relocate unchanged; only `context.x` becomes `deps.x`. The 0831/0834/0839/G66 citations inside comments are the WHY and must survive the move — a "cleanup" of them is drift.
- **Dependency direction is one-way.** `apps/cli` imports `@gobing-ai/spur-app`; `packages/app` never imports CLI (ADR-021). CLI-only collaborators (`drainIntoPrompt`, `settleClaimedMessages`, `attachSystemEventLedger`, `makeFleetRuntime`, `FleetService`, `DeliveryReconciler`, `AgentCoordinationService`) stay on the CLI side of a structural `AgentLoopDeps` seam, injected as functions.
- **Transport keeps transport work.** `--spec` validation and `parseLoopPoll` stay in the CLI; the service receives already-validated `{ recipient, pollMs, flags, runtime, runDeps }`. Moving flag parsing into `packages/app` would re-couple the service to the CLI's flag shape.
- **The proof of a pure move is an unchanged assertion set.** Existing tests pass with zero `expect(` edits; only import paths may move. New assertions would hide a behavior change.
- **Keep the public signature.** `runAgentLoop(context, flags, runtime?, deps?)` and `export type { AgentLoopRuntime }` stay so `apps/cli/tests` imports hold; the app exports `runAgentLoopCore` so the CLI's `runAgentLoop` name is not duplicated or made circular.
- **Doc repair follows the 0967 precedent.** Edit the authoritative `03_ARCHITECTURE.md` mechanism in place and bump its minor version; on the design satellite bump `updated_at`, add the task id to `related`, and append a dated amendment. Never rewrite the earlier amendment — supersede it.

### Errors fixed / avoided

- **Local variable shadowing.** Naming the local deps object `deps` would shadow the `deps?: AgentRunDeps` parameter; it was renamed `loopDeps`, with `runDeps: deps` on the call.
- **`makeFleetRuntime` deliberately stayed in the CLI.** It needs the CLI's `makeService` / `makeCheckService`; moving it would have dragged CLI-only construction into the app and broken the one-way dependency.
- **Known flake, not a regression.** `agent-run-fleet` R3 can exceed its 5s timeout under full-suite load; re-run it in isolation instead of "fixing" the assertion.
- **Doc drift the implementation missed.** The loop moved, but `docs/design/session-pinned-dispatch.md` still placed `MemberSession` construction in the CLI's `runAgentLoop`, and `docs/03_ARCHITECTURE.md:553` still said the CLI drives mode resolution. Both are T3/T9 same-commit obligations that the wrap had to repair.

### Patterns

- **Inject the seam, don't move everything.** Deferring `drain` / `settle` / `attachLedger` / `makeFleetRuntime` behind function injection kept the blast radius fixed and let "move them too" become a separate deepening step rather than scope creep.
- **One `EventBus`, built in the core.** `new EventBus()` lives inside `runAgentLoopCore` and is bound via `deps.agentService(bus)`, so the ledger listeners and the runner share one bus (0831 R4). A bus built by the CLI caller would silently desynchronize them.
- **Run-local state stays local.** `cursor`, `lastHoldKey`, `invocationStarted`, `lastExitRunId` remain locals of the call, not instance fields; a function (`runAgentLoopCore`) with one `run()` entry point beats a class, and prevents accidental reuse across loop lifetimes.
- **R5 tests need no `CliContext`.** Stub deps plus an in-memory SQLite `SystemEventDao` exercise the loop directly — the seam is what makes the service unit-testable outside the CLI.
- **Deferred work is recorded, not silently widened.** The follow-up (move drain/settle/ledger-attach into `packages/app`) is captured as a task note next to the injected seam.

### Gotchas

- **Line-number anchors rot after a dependency lands.** 0967 rewrote `agent.ts`, so 0968's Solution line anchors were stale; symbols are stable, line numbers are not — re-resolve before relying on them.
- **The auto-generated Solution change-map is a hint, not evidence.** It listed a spurious `apps/cli/src/commands/agent.ts:0` entry because the implement step recorded no Solution.
- **`expectFile` proves existence, never shape.** The wrapup pipeline's `learnings-validate` state (0986) classifies a nonempty capture — date + four-digit WBS + at least one bullet — so a narration-only capture cannot be appended verbatim to the tracked memory file.
- **A doc-owned surface triggers doc-sync even for an internal move.** The drift probe flagged `apps/cli/src/commands/agent.ts` 19×; the obligation is real and the repair is small, but skipping it leaves the satellite describing the pre-refactor location.
- **`packages/app/src/index.ts` is the barrel that must export the new types.** The service file can be perfect while the CLI import still fails — the barrel is part of the move.

### Wrapup drift audit (detection evidence, this run)

- **Detection:** `rg` over `docs/` for `runAgentLoop` / `agent-loop-service` / `commands/agent.ts`; `git show --name-only 0eaad428a` (0968 touched no doc but its task file); `git show bbfb689cf` for the 0967 repair precedent; `rg` for exported symbols in `agent-loop-service.ts` and CLI re-exports.
- **Repaired (2 files):** `docs/03_ARCHITECTURE.md` — mechanism sentence now names `runAgentLoopCore` in `packages/app/src/services/agent-loop-service.ts` as the constructor/driver and the CLI as the delegating transport, version `1.60.0 → 1.61.0` (§6.4). `docs/design/session-pinned-dispatch.md` — `updated_at 2026-09-26 → 2026-09-28`, `related += "0968"`, and a dated 0968 amendment superseding the 0967 wording (§6.5, T9).
- **Zero-finding:** `docs/04_DESIGN.md` index pointer unchanged (same satellite slug, §7.1 "unchanged owners need no edit"); `docs/00_ADR.md` needs no entry because ADR-021 ("Functionality Lives in `packages/app`") already governs the move, so no new architectural choice (T1 not triggered); the satellite's §1 "Problem, measured" snapshot was left as dated history per §7.2; the existing `project-switcher.md#fleet-ownership-and-dispatch-boundaries-g62` anchor still resolves.
- **Verification:** referenced path/symbols exist (`agent-loop-service.ts`, `runAgentLoopCore`, `AgentLoopDeps`, CLI re-exports); `bun run link-check` OK. The repo has no markdown-anchor checker and Biome ignores `docs/**`, so link verification was done by resolving the one affected anchor directly.
Doc-evolve wrapup for task `0969` (feature H21) is done. One T1 drift finding, repaired; no T3/T4/T9 edits needed.

## Drift report — 2026-09-28

Checks run: 8 (§7 items) · Findings: 1

| # | Doc | Reality says | Doc says | Authority | Trigger | Repair |
|---|-----|--------------|----------|-----------|---------|--------|
| 1 | `docs/00_ADR.md` + `docs/03_ARCHITECTURE.md` | One ledger/session core in `plugins/sp/hooks`; Pi is a normalizing adapter (`normalizePiToolEvent` → `recordToolUseEvent` / `recordSessionStart` / `recordSessionEnd`); host rows equal on all `ts`-independent fields | No record of the cross-host invariant; `03` never described the hook layer | `00` (ADR-000 admission), `03 §6.4` | T1 | Added **ADR-129** (bump 1.55.0→1.56.0) and a concise **`03 §31`** invariant (bump 1.61.0→1.62.0) |

Zero-finding checks (command-backed):
- **CLI/API/config/schema drift (T3):** `git show --stat 9114be3e8 --name-only | rg "apps/cli|packages/contracts|packages/config|drizzle"` → none. Ledger row contract already owned by `docs/design/observability-contracts.md §7.8b`; the schema was *restored*, not altered → no T3 edit.
- **Stale host claim:** `rg -n "\bPi\b" docs --glob '!tasks*/**' --glob '!features/**' --glob '!plans/**'` → only `docs/help/environment_variables.md` (outside the target set) and unrelated history-importer satellites. No doc asserted the old Pi reimplementation.
- **AGENTS.md doc map == §4.1:** extracted both file sets → identical (9 files).
- **`03` modules vs tree / `04` coverage / `01` scope / `02` phases:** no new module, command, flag, config, schema, or scope row.
- **Frontmatter/`updated_at`:** both edited docs already `updated_at: 2026-09-28`; versions bumped.

No task/feature corpus written; `git status --short` shows only `docs/00_ADR.md` and `docs/03_ARCHITECTURE.md` (plus the gitignored run-scoped artifact).

# Wrap-up learnings — run a5897859-d16c-4abb-a1b0-d3db1abde1f5

Source: `.spur/run/a5897859-d16c-4abb-a1b0-d3db1abde1f5-wrapup-tasks.json` → task `0969` (feature H21). Only the normalized, validated WBS list was read; raw input was not re-parsed.

## 2026-09-28 — 0969 (H21) Route Pi ledger and session events through the shared Claude hook cores

### Conventions

- **Cross-host parity is a data invariant, not a per-host feature.** One ledger/session core lives in `plugins/sp/hooks`: `recordToolUseEvent` (`context-post-tool.ts`), `recordSessionStart` (`context-session-start.ts`), `recordSessionEnd` (`context-session-stop.ts`). Every other host is a thin adapter that normalizes its native event into the canonical Claude payload and calls those cores. A new host (omp, Codex) adds a normalizer — never a ledger implementation. Recorded as **ADR-129** with a concise `03 §31` pointer.
- **Extend the shared core with a parameter, not a host branch.** `recordSessionStart(dir, env, now, agentFallback)` gained an optional agent fallback; Pi passes `'pi'` so one code path serves both hosts.
- **Keep the cores plugin-local.** They stay under `plugins/sp/hooks` (standalone contract, ADR-065) rather than moving into `packages/app`, so hook processes run without the monorepo.
- **TDD order for a consolidation:** add the parity tests first against the existing temp-dir + fake `pi` harness (`guard-extension.test.ts` session-lifecycle describe), confirm they fail against current code, then extract/rewire.
- **Assert parity by deep-equality after deleting `ts`.** The comparable fields are `session`, `type`, `file`, `summary`, `tokens`, `action`, `agent`, `model`; each mapped tool is driven once through the Pi adapter and once as a raw Claude payload into two temp dirs.
- **"No private implementation" is proven by a command probe, not by reading.** `rg -n "function (appendToLedger|summarizeToolEvent|readSessionId|generateSessionId|initSession|cleanupSession)\b" plugins/sp/hooks/pi/guard-extension.ts` must return none (AC R5).
- **Delete, don't layer.** Removing Pi's private helpers is the acceptance evidence; the file keeps only `normalizePiToolEvent` plus three one-line handlers.

### Errors fixed (the drift classes this closes)

- Pi's second implementation had drifted from the Claude contract repeatedly: **raw secrets in summaries, `timestamp` vs `ts`, `path` vs `file`**, plus a nested-totals gap, a wrong session schema (`session_id` / `started_at` instead of `session` / `started`), and no tier mapping. Root cause was a duplicate implementation, so the fix is one core, not another patch.
- **Latent module-load side effect removed.** `context-session-stop.ts` ran `main()` at import time; extracting `recordSessionEnd` means importing the file no longer executes the hook.
- Prior drift patches (`2d430c7f5`, `3571e710a`) fixed symptoms; this task removed the class.

### Gotchas

- **Existing Pi tests encoded the old Pi-only shapes** (`session_id`, flat totals, `type:'write'` for bash). The new shape *is* the requirement — update the assertions and note each changed assertion in `### Solution`.
- **Do not weaken the Claude-side tests to make Pi pass.** R5's test evidence included `git diff HEAD -- plugins/sp/hooks/context-hooks.test.ts` showing no removed `expect(`.
- **Hook-change gate set (run from the repo root):** `bun test plugins/sp/hooks`, `bun run typecheck`, `bunx biome check plugins/sp`, `bun run plugin-smoke` (standalone contract), `bun run spur-check` (9428 pass / 0 fail).
- **Doc obligation (T1, not T3).** The refactor established a lasting cross-host invariant, so it needed a new ADR (ADR-129) plus `03 §31`. The ledger row contract already lived in `docs/design/observability-contracts.md §7.8b` and did **not** change — the schema was *restored*, not altered, so no T3 edit.
- **No doc in the target set described the old Pi implementation**, so there was no stale claim to correct; the repair was recording the invariant, not rewriting contradicting prose.
- **Feature/task corpus stays tool-owned.** H21's status and the task's status are updated through `spur feature` / `spur task`; a wrap-up must not raw-edit `docs/features/` or `docs/tasks*/`.

### Patterns worth reusing

- **End a recurring drift class by deleting the duplicate implementation**, not by patching each symptom. The consolidation makes drift a test failure instead of a silent reader break.
- **Host-parity test shape:** drive the same event through the host adapter and the canonical payload into two temp dirs, delete the non-deterministic field (`ts`), then deep-equal the rows.
- **Normalize at the adapter boundary into the existing canonical payload** rather than inventing a host-neutral DTO — a second schema is free to drift, and the adapter is a pure function that is cheap to test.
Repaired the stale A8 status in [00_ADR.md](/Users/robin/xprojects/spur-new-runall-A8-ccef/docs/00_ADR.md), [03_ARCHITECTURE.md](/Users/robin/xprojects/spur-new-runall-A8-ccef/docs/03_ARCHITECTURE.md), [04_DESIGN.md](/Users/robin/xprojects/spur-new-runall-A8-ccef/docs/04_DESIGN.md), and [downstream-board-modules.md](/Users/robin/xprojects/spur-new-runall-A8-ccef/docs/design/downstream-board-modules.md). `git diff --check` passed; no tests or task/feature corpus writes.

The requested artifact is [.spur/run/3499f03b-8d13-426f-8269-2985de5d0373-wrapup-learnings.md](/Users/robin/xprojects/spur-new-runall-A8-ccef/.spur/run/3499f03b-8d13-426f-8269-2985de5d0373-wrapup-learnings.md). Its raw Markdown follows.

# Working learnings — 2026-09-28

## 0988 — Prove and package the Board shared runtime and downstream authoring contract

- React version equality does not prove a shared runtime. Verify object/function identity in the installed renderer with a real browser and an independently installed consumer.
- A native entry needs the host import map before the entry is evaluated, and its React/JSX facades must resolve to the renderer's actual client-build modules. Generate explicit supported specifiers; a wildcard or standalone React bundle can claim more than the host can guarantee.
- Keep the authoring type in one source and emit a declaration-only package export. This gives consumers a public type seam without adding a React runtime dependency to the CLI.
- A production CJS interop boundary can hide named exports from Rollup's static `export *` analysis. Derive facade exports from measured runtime bindings and prove the packaged result instead of trusting source syntax.
- Run the post-check through its normal gate context: standalone coverage rules can fail when the coverage report they consume has not been produced.

## 0989 — Load and serve validated project module catalogs and restricted assets

- Validate the declaration union strictly, then run cross-entry checks separately: disabled entries still need structurally valid, unique, non-colliding identities even though they should cause no asset IO.
- Resolve enabled assets before listening and check both lexical containment and real paths. Recheck request paths at the asset boundary; a safe-looking relative path can still escape through a symlink.
- Mount fixed module asset routes before static and SPA fallback routes. Missing JavaScript or CSS must return an actual error instead of the Board's `index.html`.
- Keep server filesystem roots private in the catalog DTO. Publish only safe URLs and metadata; ordinary CLI config reads should not probe downstream assets.
- A green assertion count can still accompany a failed gate: this task's first run stopped at Biome with export-order and formatting errors, before typecheck or tests. Fix the earliest gate failure, then rerun the required chain.

## 0990 — Render native downstream modules through one Board registry

- Resolve the catalog once, then pass that same composed registry to routes, sidebar, active-module lookup, and layout. Parallel snapshots or mutable registration make these surfaces disagree.
- Turn a failed contribution into a navigable diagnostic entry so one broken module does not silently disappear or take built-ins down. Bound entry and stylesheet loading independently.
- Unit tests can pass while the production path remains unproven. A route-identity adapter and a real catalog path exercise different seams; keep an installed, real-browser composition proof for the final integration.
- Coverage gates measure executed behavior, not just asserted shape. A component function that is only checked for existence may leave its source branch below the per-file threshold.

## 0991 — Embed URL resources in the Board workspace

- An iframe `load` event does not establish that the child app is usable; browsers can fire it for blocked content. Do not expose readiness state from that event. Keep the external-open action available.
- A plain frame adapter can preserve browser policy with little code: pass the configured URL through, set an accessible title, and leave sandboxing and messaging absent unless a concrete contract requires them.
- DOM test environments may navigate a rendered iframe and trigger real network failures. Use a non-navigating URL for adapter-only tests and reserve framing-policy assertions for a real browser.
- Keep framed-workspace layout derived from the active module, so temporary panel/overlay changes do not mutate or overwrite saved Board preferences.

## 0992 — Validate downstream installs and publish module authoring guidance

- The composed browser proof caught a mismatch between module identity and route identity: downstream entries use `id: <id>` and `route: modules/<id>`, so active-module layout lookup must use the route key. Unit fixtures that alias the two can mask this class of bug.
- Test the shipped composition path with its real catalog and asset routes, without the earlier proof adapter. It verifies the actual interaction between import-map loading, registry provider, router, error boundary, frame adapter, and layout.
- CDP event collections are asynchronous snapshots. For expected events, wait with a bounded timeout; for forbidden events, assert absence immediately. One-shot reads can pass in isolation and flake under the full suite.
- Make documentation examples executable evidence: extract the marked config example and parse it through the production schema/validator, and assert that initialization keeps the default module list empty.
- Keep unproven integration paths explicit. Per-origin catalog isolation and fresh-load behavior do not by themselves prove driving the project switcher or a changed-selection restart end to end.
Doc-evolve wrap-up complete.

**Repair (1 finding):** Task 0999 made `packages/config/tests/board-modules.test.ts` parse *every* YAML fence in `docs/design/downstream-board-modules.md`, but the guide still said only the §6 examples are test-parsed. Stale in two places; repaired in `docs/design/downstream-board-modules.md:63` and `:137`. `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md` had no drift — pointers resolve, no surface change (test-only diff), `updated_at` unchanged and correct. No task/feature corpus written.

**Verification:** `(cd packages/config && bun test tests/board-modules.test.ts)` → 15 pass / 0 fail after the edit. `git status` shows only the satellite modified.

**Artifact:** `.spur/run/8a504e95-0e08-4711-a43e-5cb7c487becd-wrapup-learnings.md` (0 fence lines).

# Wrap-up Learnings — run 8a504e95-0e08-4711-a43e-5cb7c487becd

Batch: task 0999 (feature A8). Base `7e442aab`, head `e1c89fa33`. Diff was test-only plus the task record:
`packages/config/tests/board-modules.test.ts`, `apps/web/tests/components/BoardLayoutFramed.test.tsx`,
`apps/web/tests/components/ThemeToggle.test.tsx`, and the 0999 task file.

## 2026-09-29 — Task 0999 — Harden published authoring-example validation against unmarked code fences

### Conventions

- In `docs/design/downstream-board-modules.md`, a YAML fence IS a config example. Every yaml/yml fence in
  the guide is parsed by `packages/config/tests/board-modules.test.ts` through `spurConfigSchema` and its
  `bootstrap.modules` through `validateBoardModuleDeclarations`. A non-config snippet must use a different
  fence language (e.g. text). No exemption marker.
- No exemption marker. The proposed `board-modules-authoring-example:exempt` was rejected: it contains the
  validating sentinel as a substring, so the existing `includes()` filter would have selected the "exempt"
  fence as the validated example — a latent bug. The cheap escape is choosing a different fence language.
- Guard against a vacuous pass with an at-least-one assertion, not an exact count
  (`expect(fences.length).toBeGreaterThan(0)`), so adding a legitimate fence later does not require editing
  the guard.
- Prove a hardening test can fail. Poison a fence, confirm the failure names the line, then revert. A
  validation test that passes on the current (already-valid) input proves nothing about the guard.
- Test-only changes do not trigger T3. No production/CLI/config/schema surface changed, so `00`, `03` and
  `04` needed no edit; the only doc repair was a factual description of the test's enforcement scope in the
  design satellite.
- Failure template names the guide line, not just the error: `downstream-board-modules.md:LINE: MESSAGE`.

### Patterns

- Widen validation instead of partitioning it. Replace a sentinel-gated extractor with one that returns
  every fence plus its 1-based start line, then filter only where the sentinel semantics are needed. Smaller
  diff, closes the live hole immediately, lands green when existing inputs already conform.
- One extractor, two consumers. `yamlFences(markdown)` returns `{line, body}`; the legacy sentinel test
  filters it, the new all-fences test iterates it. Line-number math stays in one place.
- 1-based line from a regex match: `markdown.slice(0, match.index).split('\n').length`. Fence regex matches a
  column-0 opening fence with an optional yaml/yml info string, a non-greedy body, and a column-0 closing
  fence, under the `m` flag.
- Accumulate failures, do not fail fast: collect `downstream-board-modules.md:LINE: MESSAGE` strings into an
  array and assert `toEqual([])` so one run names every offending line.

### Errors fixed / gotchas

- Sentinel-substring trap (latent): a marker containing the sentinel as a substring is matched by
  `includes()`. Any future sentinel/exemption scheme must not use substring matching for selection.
- Unclosed YAML fence at EOF is silently unmatched by the fence regex, so it skips validation; the
  at-least-one guard cannot catch a second unclosed fence. Accepted ceiling for a two-fence guide; upgrade
  path is a fence-pairing / count-parity assertion if the guide grows (review residual F1).
- Global `fetch` mutation violates `no-globalthis-fetch-mutation`. The remediation hop replaced the
  `globalThis.fetch` swap with the pre-existing seam `setFetchForTesting` / `resetFetchForTesting` in
  `apps/web/src/lib/rpc-client.ts`; `resetFetchForTesting()` runs in `afterEach`. Cast fetch stubs to
  `typeof fetch` for the web typecheck.
- Seam scope: the stub intercepts only rpc-client-routed fetch (`_testFetch` consumed in `fetchWithTimeout`);
  a future raw `fetch()` in a component would reintroduce happy-dom CORS noise — a loud failure, not a
  silent one. Grep confirmed zero direct `fetch()` callers in `apps/web/src` at the time (review residual
  F2).
- Test-only diffs still exercise `apps/web` global state: `ThemeToggle.test.tsx` `afterEach` clears
  `globalThis.matchMedia` (pre-existing, outside the fetch rule scope).

### Doc-evolve wrap-up (§7.1 / §7.2)

- Detection ran against the affected owners: the `docs/04_DESIGN.md` index row, the `docs/00_ADR.md` and
  `docs/03_ARCHITECTURE.md` pointers, and the `docs/design/downstream-board-modules.md` satellite.
- Finding: the guide's two sentences describing test scope were stale after 0999. They implied only the §6
  examples are parsed, while 0999 now parses every YAML fence including the §4 contract example at the §4
  fence. Repaired both in place; the §4 example is now explicitly named as parsed, and §6 states the
  non-config-snippet fence-language rule.
- Clean: the `04` index pointer resolves; the `00`/`03` pointers resolve; frontmatter `updated_at`
  (2026-09-28) matches the same-day edit; no competing ledger, no scope/status change, no broken anchors.
- Verification after the prose repair: `(cd packages/config && bun test tests/board-modules.test.ts)` —
  15 pass / 0 fail (no YAML fence added, so the all-fences test is unaffected).
- Scope note: only the design satellite was edited. Task/feature corpus was not written.
## 2026-09-29

- 1009: `quality-gate.ts run` needs `wbs` + `qualityGateCmd="bun run spur-check"` + `proofDigest` env or it silently skips the gate (false PASS). Proof digest = fingerprint BEFORE implement; digest bracket (before/after gate) is the tamper check.
- 1009: `task verdict --from-answer` requires every AC row to carry executable evidence unless the AC id is tagged `[advisory]`/`[non-core]`/`[docs-only]` (`task-verdict.ts` `applyAcceptanceCriteriaEvidenceRule`); `doc` normalizes to `static-ref`.
- 1009: `residual-scan fold` is downgrade-only (PASS→PARTIAL when blocking>0). Write residual deferrals BEFORE the first fold; recovery = re-run `task verdict --from-answer`, re-bind proof jq, re-fold.
- 1010: NEVER append `## Review` to a task file by hand — `task record` writes `### Review` from the verdict file (wrong order → duplicate top-level sections → record fails; worse, a folded verdict's findings get rendered into the corpus and re-parsed by the next scan = PARTIAL feedback loop). Recovery: `task verdict --from-answer` → proof-bind jq → `task record` (rewrites Testing+Review from clean verdict) → then scan/fold.
- 1010/1011: `testing→done` requires `task run-link <wbs> --source task-pipeline --run-id <rid>` first; else "No pipeline run recorded". `record-feature-sync.ts` needs env `wbs=<n>`.
- 1011: batch tail order that works: record → feature-sync → residual scan → fold → settle → strict-core check → run-link → done → driver commit.

## Doc-evolve wrapup — task 1012 (2026-09-30)

**Checks run:** focused §7 audit of the task's changed surfaces (drift-audit + sync-check + contract-verify) · **Findings: 0 repairs** in `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/*`.

| # | Candidate | Reality says | Doc says | Authority | Judgment |
|---|---|---|---|---|---|
| 1 | `execution-batch.md` (drift-probe `plugins/sp/skills/**`) | 1012 adds owned-evidence enumeration at WT-4a | Reference updated in the same change (`:511-521`, AC6) | detail owner | synchronized — T3/T9 met |
| 2 | `docs/03` §29 | batch isolation model unchanged | "one tree per task / rebase-then-ff"; delegates driver contract to `execution-batch.md:1169` | `03` | no delta |
| 3 | `docs/design/planning-workflow-contracts.md:541` | runall entry unchanged | delegates batch detail to `execution-batch.md` | satellite | pointer unchanged |
| 4 | `docs/04_DESIGN.md` | no CLI/flag/config/schema added (`git diff` shows no `.command(`/`.option(`) | index | `04` | no delta |
| 5 | `docs/00_ADR.md` | refinement of existing 0975/0984 mechanism inside ADR-127 | no ADR entry | `00` | T1 not triggered |

**Zero-finding checks (commands):** `rg "persist-out|persistWorktreeRuns|persist-worktree" docs/00_ADR.md docs/03_ARCHITECTURE.md docs/04_DESIGN.md docs/design/` → none; `rg "execution-batch.md" docs/03_ARCHITECTURE.md docs/design/` → 3 delegating pointers, none changed; frontmatter of `00`–`05`/`99` matches §4.1 rows, `edit_rules` point to §6.x, `updated_at` plausible. No task/feature corpus written.

Artifact: `/Users/robin/xprojects/spur-new/.spur/run/1012-verify-wrap-20260930-wrapup-learnings.md` (45 lines).

## 2026-09-29 — task 1012 (persist-out forwards task-cited .spur/run evidence artifacts; feature A9)

**The original diagnosis was wrong — verify the premise against shipped code before implementing.**

- 1012 was chartered to add task-cited evidence forwarding, but that already shipped in 0984 (commits `9e131b141` / `a77b28028` / `fd0a81872`). The real gap was **run-owned** evidence the task file never cites by path (`<wbs>-verdict.json`, `<runId>-route-reason.txt`, check receipts) — it died with the worktree. The 1008 task file cites exactly one run path; its Testing section says "Verdict: PASS (from verdict artifact)" with no path, so the citation scan had nothing to fire on.
- Refine rewrote R1/R2: the proposed `--evidence <path>` flag duplicated 0984, and the proposed "conflict → report and continue / missing → warning" would have regressed 0984's fail-closed guarantees. Cost of not checking first: a full refine cycle and a rewritten task name/scope.
- Rule: before adding a mechanism, grep the surface the task names for an existing implementation. A "missing feature" report is a hypothesis, not evidence.

**A doc that promises behavior the code only delivers conditionally is drift.**

- `execution-batch.md:1117` said WT-4a persists `<wbs>-verdict.json` into the invoking tree, but that was only true when the task happened to cite it. An unconditional doc claim over a conditional code path is the same defect class as a stale contract — fix the code or qualify the doc.

**YAGNI on script surface.** The proposed `--evidence <path>` flag was dropped: the ownership-prefix rule plus literal citations cover the cases, and it avoided a script-surface change — the script owns no persistence policy.

**Section discipline: planning content belongs in Design/Plan, not Solution.** A refine correction moved the plan narrative out of `### Solution`; the section was replaced with an explicit pre-existing-change note plus shipped file:line citations.

## 2026-09-30 — task 1012 (implementation + verify)

**Only ENOENT means "no owned directory"; every other listing failure must propagate.**

- `readdir(...).catch(() => [])` swallowed ENOTDIR/EACCES. A real fixture (valid source DB, no run rows, an unciting task file, a regular file at source `.spur/run`) returned `{ok:true,persisted:0,skipped:[]}` and still created the target DB.
- Fix: `readdir` tolerates ENOENT only; ENOTDIR/EACCES and other errors propagate before any invoking-tree write → wrapper exits 1 with `{ok:false,error:...}` → WT-5 retains the worktree.
- AC4 uses ENOTDIR (not permission bits) because permission-bit behavior varies by runner; pick the deterministic failure mode for the test.

**State the exact scope of a "zero-write" guarantee.** The source DB opener (`openInlineRunProjectDb`) is migrated/read-write, so the guarantee is *prevalidation safety for the invoking tree*, not a transaction across the source DB or all late I/O failures. Claiming "read-only source" or "atomic" would be false.

**Ownership = filename prefix, not directory copy.**

- Owned = direct children of the worktree's `.spur/run/` named `<wbs>-…` (WBS = each forwarded task file basename's leading four digits before `_`) or `<runId>-…` (every source `runs` row, whichever task it ran).
- `<runId>.md` / `<runId>.state.json` stay with the record-transfer path; a conflict there is a reported skip, not a refusal.
- Files matching neither a citation nor an ownership prefix are left behind. Run-id prefixes come from *all* source run rows — do not claim other-task artifacts are excluded.

**The 64-name cap applies to the deduplicated union** of cited and owned names; a name selected by both counts once. Over-cap rejects before target writes.

**Fail closed on a divergent owned target.** A stale `<wbs>-verdict.json` in the target refuses and is preserved; the operator reconciles by hand and the worktree is retained. "A green run can never destroy its own evidence" outranks convenience — revisit only if it proves frequent.

**Preserve the legacy path exactly.** Omitted `taskFiles` and `[]` transfer only rows + two-file records; without `--task-file` nothing is enumerated.

**The checked-in portable twin needs regeneration plus subprocess coverage.** `bun run build:plugin-lib` regenerated `plugins/sp/lib/inline-run.generated.mjs` after the app-service change; AC5 drives the checked-in `plugins/sp/scripts/inline-run-setup.mjs` and the generated bundle through the subprocess helper — no mock of the persistence service. The wrapper script itself needed no change: its existing catch already prints `{ok:false,error}` and exits 1.

**Tests were written before the code they cover.** Recorded red-first evidence: ownership tests failed 3/20 before the enumeration existed, and ENOTDIR tests failed in both suites before the ENOENT-only change. That receipt is what proves the tests bite.

**Declare deviations, even benign ones.** The one deviation — the source DB is opened twice (enumeration, then transfer) instead of hoisting the transfer block — was recorded rather than hidden; the smaller diff was the chosen tradeoff.

**Doc ownership for the batch surface (doc-evolve wrapup).** The wrapup drift probe treats `plugins/sp/skills/**` as a doc-owned surface, but the batch driver's detail owner *is* `execution-batch.md`: `docs/03_ARCHITECTURE.md` §29 and `docs/design/planning-workflow-contracts.md:541` both delegate to it. Updating that reference in the same change is the whole T3/T9 sync — no `docs/00`/`docs/03`/`docs/04` edit and no index-pointer change. The §29 isolation sentence ("the invoking tree takes no task writes while the batch runs") is not contradicted by evidence writes under `.spur/run/`, which are not task-corpus writes. No ADR is warranted: this refines the existing 0975/0984 mechanism inside ADR-127's isolation model, not a new architectural choice.
## Working learnings — batch runall-A9-485e wrapup (tasks 1013, 1014, 1016, 1018, 1019)

### 2026-09-30 — task 1013: Exclude transient `.tmp-*` fixture dirs from `require-corresponding-test` (commit 6fb97bed7, done 18:03Z)

- Gotcha: the rule engine (`@gobing-ai/ts-rule-engine`) does **not** read `.gitignore` — ignore rules hide files from git, not from rule evaluators. Include globs like `apps/**/src/**/*.ts` reach into CLI test fixture trees built under `apps/cli/tests/.tmp-<name>-<epoch>/` whenever a run is killed before teardown, and a fixture's own `src/foo.ts` then fires `test-location:missing`.
- Gotcha: reproduce with a **src file inside** the leaked dir. An empty leaked dir, or one holding only `*.test.ts` / `.spur/` / `docs/`, produces no finding; the original report's repro (empty dir, stray `a.test.ts`) did not trigger the rule and was replaced during refinement.
- Pattern: smallest fix is one exclude row in the rule config — `"**/.tmp-*/**"` (same pattern intent as `.gitignore:151`) under `require-corresponding-test` in `config/rules/structure/test-location.yaml`; the evaluator's exclude-skip drops the file before the missing-test branch (`test-location-evaluator.js:63/66`). Config-only; the runtime layer `.spur/rules/…` is a byte-identical mirror, no regeneration needed (`apps/cli/config` is generated/gitignored).
- Pattern (evidence under constraint): when live in-repo probes are cancelled, certify at engine level instead — run the engine's own `matchesGlob` over the probe paths (14/14 assertions: probe src file matches include AND exclude; real `packages/app/src/*.ts` matches include and no exclude) plus a clean-tree `spur rule run --rule require-corresponding-test --json` (exit 0, 0 findings).
- Scope notes: `bun run corpus-check` is `task check --corpus` and does not cover rule config; making the engine honor `.gitignore` is an engine change in `@gobing-ai/ts-rule-engine`, deliberately out of scope.

### 2026-09-30 — task 1014: WT-5 divergence recipe for non-FF batch finalize (commit 4d1a7845f, done 19:53Z)

- Root cause pattern: batch finalize is a **runbook, not code** (`plugins/sp/skills/spur-dev/references/execution-batch.md` WT-4/WT-5); no `.ts` runs `git merge`. Check for a real code target before planning code changes — "edit the packages/app lib" had no target.
- Convention: FF-only integration is deliberate (`execution-batch.md:925-930`) — generated corpus files are conflict-prone, so an unattended merge is either trivially correct or does not happen. The driver never merges/rebases/resolves; divergence recovery is operator-run.
- The operator recipe now encoded in WT-5 for halt cause `non-FF base ref` (cost ~35 min manually before): (1) checkout the base ref, then integrate the branch as `git merge --no-ff --no-commit <branch>` — merge commit, never a rebase, because task evidence cites branch commit SHAs; (2) resolve source conflicts by hand, **regenerate** generated files with the project generator (`bun run build:plugin-lib`, `bun run --filter @gobing-ai/spur build:bundle`) instead of hand-merging them; (3) run `qualityGateCmd` once, after all conflicts; (4) `git commit -F <message-file>`; (5) WT-4a persist-out **before** cleanup, then WT-4b/4c cleanup, marker `merged`. Ordering matters: regenerate before the gate, persist-out before cleanup.
- Gotcha: the repo's interactive-git guard blocks a bare integrate (`git merge` without flags — editor opens) and can also flag `rg` patterns containing `git …`; `--no-commit` leaves the commit to `git commit -F`, and verification rg patterns may drop the literal `git` prefix (superset match) to clear the guard.
- Pattern: doc-contract pins enforce runbook text — `plugins/sp/tests/parallel-isolation-contract.test.ts:83-87` pins "exactly one `--no-ff` occurrence" (the sanctioned recipe) with per-section negative pins; update the pin when the sanctioned text changes and keep zero-occurrence failures.

### 2026-09-30 — task 1016: Reuse full-tier PASS check receipts in the quality gate (commit c6ee63648, done 21:14Z)

- Root cause: check receipts (0939) were wired for reporting (`quality-gate.ts status`, `reuse: true`) and for the FAIL no-progress skip (0940), but `runQualityGate` itself never read a PASS receipt — every `test`/`test-recheck` re-entry at an unchanged proof digest paid ~4–5 min for a full gate again (~30 such runs in A9). When something reports `reuse: true`, check whether the runner honors it, not just the status command.
- Pattern: reuse short-circuit at the top of `runQualityGate` (run/recheck modes), built on the existing fail-closed `readReceiptStatus` (`quality-gate.ts:276-287`): reuse requires `status: PASS` + `tier: full` + non-empty digest match; missing/failed/stale/light-only/empty-digest all fall through unchanged. On reuse: tee `check.reused — full-tier PASS receipt at input digest <digest>; gate skipped` to stdout + `<wbs>-test-gate.log`, write `PASS` to `<wbs>-test-gate.status`, return the green shape with `attempts: 0`, and **never invoke the receipt writer** (receipt bytes stay untouched).
- Convention (anti-laundering invariants): only `full` writes the receipt consulted later; a no-progress skip writes nothing so a skip can never launder a FAIL into PASS; light-tier PASS never reuses; `review` entry still requires a full green gate on exactly these proof inputs.
- Test pattern: sentinel gate command (writes a file) proves the gate did not run on reuse; a five-state loop (missing receipt, PASS at different digest, light-tier PASS, FAIL receipt in run mode, empty `proofDigest`) proves no over-reuse; the 0940 no-progress test stays green unedited.
- Convention: docs-ahead-of-code — ADR-124 and `workflow-catalogue-refactor.md` §4 already specified reuse-on-PASS-at-digest; the fix implemented the documented contract, so **no doc edit** was needed. When a doc owns the contract, code catching up is the repair, not a doc change.
- Gotcha: editing `packages/app/src/services/quality-gate.ts` requires regenerating the plugin build twins (`plugins/sp/lib/quality-gate.generated.mjs`, `plugins/sp/scripts/quality-gate.mjs`) or the `stale_twin` gate fails; the plugin twin test pinning the old contract ("PASS receipt never skips the recheck") must be flipped to the new anti-laundering invariants.
- Task narrowing pattern: of 7 original requirements only R2 was open; refinement records a per-requirement status table (exists / open / dropped with reasons) and narrows the task to the open one instead of re-implementing existing behavior.

### 2026-09-30 — task 1018: Placement scan detects dynamic DB imports in plugin scripts (commit 43f745dfa, done 22:23Z)

- Pattern: close the regex-evasion gap — static value-import detection (`DB_IMPORT_RE`) missed `import('bun:sqlite')` / `import('drizzle-orm/…')`; the new `DB_DYNAMIC_IMPORT_RE` (`scripts/commands/script-contract-check.ts:537`) runs **only in the else-branch** when the static regex misses, per line, skipping comment lines, at most one `db-import` finding per file.
- ponytail ceiling marked in code: trailing-comment and template-string cases are best-effort (per-line, trimmed non-comment lines) — upgrade path is a proper AST parse if evasion becomes real.
- Baseline convention: `config/script-placement-baseline.json` can only **shrink** — a newly detected finding kind on an existing row is a scan-widening correction, handled by annotating that row (`kinds: ["budget","db-import"]` + reason citing the task), not by adding an exempted file; `stale-baseline` fires only when a listed kind is no longer produced.
- Concrete case: `plugins/sp/scripts/daily-summary/daily-summary.ts` baselined with budget+db-import (read-only history-health query via dynamic `bun:sqlite` import).

### 2026-09-30 — task 1019: residual-scan/workflow-step-profile adopt shared `spurCommand`; sweep staging robustness (commit baf51b8ed, done 23:16Z)

- Pattern: one shared helper for CLI invocation — `plugins/sp/scripts/*.ts` import `spurCommand` / `defaultSpurBin` from `plugins/sp/lib/spur-bin` instead of per-script copies; fallback maps `undefined → 'spur'` (`spur-bin.ts:17-23`), and a `--spur-bin` flag still overrides. Delete the local duplicates so there is one writer of invocation semantics.
- Convention: the 0983 sweep test stages **all of `plugins/sp/lib/`** via `cpSync` recursive into the sandbox, so any lib file a script imports resolves regardless of which helper is added next.
- Convention: `.mjs` twins are regenerated via `superskill script convert`, never hand-edited; `bun run plugin-smoke` must pass after twin regeneration (plugin standalone contract).
- Wrap-time doc drift found and repaired: `docs/design/harness-surface-governance.md` §2 and ADR-130 enumerated `plugins/sp/lib` as "`env.ts` and generated bundles" — stale since A9 W4 added `spur-bin.ts` (commit 04e3505d6, 2026-09-30, one day after the doc's last touch); both repaired to name the shared `spur-bin.ts` spur-CLI invocation helper (00 bumped to 1.58.0, updated_at 2026-09-30).

### 2026-09-30 — cross-task (batch A9 wrapup)

- Batch hygiene: sibling tasks that both rebuild generated plugin output (1016's quality-gate twins, 1019's residual-scan/step-profile twins) run one after another, each from a clean tree, to avoid mixing generated-file churn across task diffs.
- Worktree batch flow: task evidence cites branch commit SHAs, so divergence recovery must produce a merge commit, never a rebase — SHA preservation is a traceability requirement, not a style preference.
- Refinement discipline that paid off: re-verify filed issues before implementing (1013's original repro didn't trigger the rule; 1014's "stalled with no guidance" overstated the gap; 1016 had one open requirement of seven); record overlap checks between sibling tasks ("Overlap with 1018/1019?") in Q&A to prevent duplicate edits.
- Doc-evolve wrapup result: one real drift (lib enumeration), four clean surfaces — the docs had already absorbed ADR-124's reuse contract and ADR-130's placement contract; 03 §29's operator-decision divergence statement survived 1014's runbook change untouched.
- Wrapup verification practice: zero-delta claims need two kinds of coverage — exact-term grep **and** an alternate-terminology sweep — before rating HIGH; judgment calls (amendment-vs-editorial, pointer scope) are rated MEDIUM and surfaced to the reviewer instead of being silently absorbed into the HIGH bucket.

## 2026-09-30 — Task 1037

- **Convention discovered:** Wrapup doc-sync (sp:doc-evolve wrapup) repairs project-level drift only in `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/*` — never `plugins/**`, `docs/help/**`, or task/feature corpus, even when a reviewer routes findings there. The stale `learning-capture` state name was fixable only in `docs/design/e2e-workflow-for-system-development.md:70,237,508,521,659`; the same stale name remains intentionally untouched in `plugins/sp/skills/spur-dev/references/cross-cutting.md:652,667`, `docs/help/how_to_use_spur_for_daily_software_development.md:523`, and `docs/help/how_to_use_dev_slash_commands_for_daily_software_development.md:319` (out of hop scope).
- **Convention discovered:** Design satellites recording historical re-keyings keep old state names on purpose — `docs/design/workflow-shell-ownership.md:263`, `docs/design/harness-surface-governance.md:148`, and `docs/design/run-record-contract.md:91` cite `learning-capture` as dated history, not live claims. Drift repair renames live-shape statements only; "fixing" historical records rewrites evidence.
- **Pattern that worked:** New trusted `sh -c` workflow vars must be registered in the trusted-var inventory at `docs/design/lifecycle-projection-integrity.md:23-24` at wrap-up: `docTripwireCmd` (1037, `config/workflows/wrapup-pipeline.yaml:120`, state :329-348) joined `featureGateCmd` as the second trusted-config var. Key semantic delta to record: `docTripwireCmd` FAIL is blocking (routes wrap-up to `failed`, `failed-check`) while `featureGateCmd`'s gate failure stays advisory (exit 0).
- **Error hit and resolved:** The run's first test-gate FAIL was environmental, not diff-related — Biome's `vcs.useIgnoreFile` ignored the whole worktree under `.spur/` and checked 0 files (run record 02:35Z). Resolved at test-recheck by an explicit-path Biome accommodation (dirs-only TOPS), superseding the stale FAIL receipt; lesson: recheck gate failures for "0 files checked" before treating a receipt as diff evidence.
- **Gotcha:** `lifecycle-projection-integrity.md:23` still claimed the pre-0775 `featureGateCmd` default `bun run spur-check-new`; the live default is `$spurBin feature check "$feature"` (`config/workflows/wrapup-pipeline.yaml:113`). Reviewer P4 findings are report-only and no stage repairs them automatically — treat P4s as the wrapup doc-sync hop's worklist, else stale facts ship in the wrap commit (now catchable by the new `doc-tripwire` hop, but only for repo-wide test surface).
- **Gotcha:** `e2e-workflow-for-system-development.md`'s wrapup shape sections (mermaid :70, State contract :505-511, required-actions table :519-527) are lossy by established practice — they also omit `learnings-validate`, `repair`, `feature-verify`, and terminal states, and prior hop additions (0607, 0915) did not sync them. This hop fixed only the false state names; a full shape reconciliation is a separate doc-evolve audit scope.
- **Gotcha:** Wrapup worst-case path is now 9/10 transitions against `iterationBound: 10` (reviewer P4, no wedge today); the next wrapup hop addition must bump the bound or the pipeline wedges before `done`.

Batch: **task 1037** (`["1037"]` from the validated capture). Drift repaired in `docs/design/*`; `00_ADR.md` / `03_ARCHITECTURE.md` / `04_DESIGN.md` needed no change (no architectural choice per §6.1, no CLI/API/config contract change — verified by grep, ADR diff empty).

| File | Repair |
| --- | --- |
| `docs/design/e2e-workflow-for-system-development.md:70,239,505-530` | Added 1037's `doc-tripwire` hop (+ `learnings-validate`, `feature-verify`) to mermaid, State contract, required actions, Rules; corrected stale `featureGateCmd` default `bun run spur-check-new` → `$spurBin feature check "$feature"`; stated the check-hop exclusion in "Why 27"; `updated_at` |
| `docs/design/workflow-shell-ownership.md:50-60,251-266` | New `doc-tripwire:onEnter:0` inventory row (option e, `EXT + POLICY`), `5 → 6 compound`, `2026-09-30 delta (1037)` note, `updated_at` |
| `docs/design/lifecycle-projection-integrity.md:23-24` | Verified the earlier hop pass's `docTripwireCmd` row and `featureGateCmd` correction; kept |

Verification: `bun run test-repo-wide` → 7 pass / 0 fail (adr-supersession included). Task/feature corpus untouched.

## 2026-09-30 — Task 1037

### Conventions

- **Wrapup doc-sync scope.** The `sp:doc-evolve` wrapup hop repairs project-level drift only in
  `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, and `docs/design/*`. `plugins/**`,
  `docs/help/**`, and task/feature corpus are out of scope even when a reviewer routes findings there;
  those findings go back to the owning surface.
- **Dated snapshots vs live counts.** `docs/design/workflow-shell-ownership.md` records its
  shell-program totals (58 pre-migration, 67 re-count) as dated measurements. A new program is added
  as a dated delta note plus a table row and a bumped section count — never by rewriting the snapshot
  totals.
- **Numbered "steps" tables and route blocks have different completeness rules.** The e2e doc's
  "27 Steps" table is the operator-walked sequence and deliberately excludes guard/check states; its
  State contract block is the route and must name every state on it. Reconcile the route block and
  state the exclusion rule (as done in "Why 27") instead of renumbering the steps table.
- **A stale fact fixed in one satellite must be grepped across all satellites.** `featureGateCmd`'s
  pre-0775 default `bun run spur-check-new` was corrected in `lifecycle-projection-integrity.md:23`
  but left standing in `e2e-workflow-for-system-development.md:239`. Fix pattern: after any
  var-default correction, `grep -rn` the stale literal across `docs/`.

### Patterns that worked

- **Drift audit = deterministic detection, then judgment.** The live surface read from
  `config/workflows/wrapup-pipeline.yaml` (state ids, vars block, every `kind: shell` action) diffed
  against the documented surfaces via `grep -rn`. The 00/03/04 zero-finding verdict is backed by
  those greps, not by reading alone.
- **Route-shape reconciliation, bounded.** For 1037's new `doc-tripwire` hop: the mermaid wrap-up
  node, the State contract block, the required-actions table, and the trusted-var Rules bullet in
  `e2e-workflow-for-system-development.md`; plus a `doc-tripwire:onEnter:0` row and a
  `2026-09-30 delta (1037)` note in `workflow-shell-ownership.md`.
- **A new `kind: shell` action in a shipped workflow YAML creates a shell-ownership obligation.**
  `docs/design/workflow-shell-ownership.md` asserts every `onEnter`/`onExit` shell program has a
  decided owner, so `doc-tripwire:onEnter:0` (trusted `docTripwireCmd` through `sh -c`) had to be
  classified option (e) `EXT + POLICY`, carrying the blocking-FAIL semantic that distinguishes it
  from `featureGateCmd`.

### Gotchas

- **`docTripwireCmd` FAIL is blocking; `featureGateCmd` failure is advisory.** The tripwire routes
  the wrap to `failed` with `terminalReason: failed-check`; the feature gate prints PASS/FAIL and
  exits 0. Recording one semantic without the other misstates the wrap contract.
- **A guard-style check hop does not belong in the operator-walked steps table.**
  `learnings-validate`, `doc-tripwire`, and `feature-verify` are pipeline states the route block
  lists but the 27-step table excludes under its own "outcomes and guards are not steps" rule.
- **Wrapup worst case is 9/10 transitions against `iterationBound: 10`.** The next hop added to
  `wrapup-pipeline.yaml` must bump the bound or the pipeline wedges before `done`.
- **Biome in a worktree under `.spur/` can check 0 files.** `vcs.useIgnoreFile` can ignore the whole
  worktree; a "0 files checked" gate result is an environment signal, not diff evidence — recheck
  before treating a receipt as a FAIL on the change.
- **The repo-wide tripwire surface is 7 tests in one file.** `bun run test-repo-wide` runs
  `repo-wide-tests/` (including `adr-supersession.test.ts`), so a docs-only wrap edit is cheap to
  verify; add a subset selector only when runtime measurably hurts wraps.

### Verification

- `bun run test-repo-wide` → 7 pass / 0 fail (adr-supersession included) after the docs edits.
- `git diff --stat HEAD -- docs/00_ADR.md docs/03_ARCHITECTURE.md docs/04_DESIGN.md` → empty: no
  architectural choice or CLI/API/config contract changed, so §6.1 (no ADR) and the 04 index were
  correctly left alone.
## Drift report — 2026-09-30 (wrap doc-sync, task 1037)

**Repaired (1 file, in scope)**

`docs/design/workflow-shell-ownership.md` — the wrap-up classification table contradicted the YAML it owns:

| # | Reality (YAML) | Doc said | Repair |
|---|---|---|---|
| 1 | 10 `onEnter` shell programs in `wrapup-pipeline.yaml` (excluding the shared run-start `script-root` resolver, which no workflow table classifies) | `### wrapup-pipeline.yaml (6 compound)`, 6 rows | table re-counted 6 → 10 rows; heading updated |
| 2 | `doc-sync` is `agent.run` only; the 7-line append program is `learnings-append:onEnter:0` (0986) | phantom row `doc-sync:onEnter:1` | row replaced by `learnings-append:onEnter:0` |
| 3 | route-reason writer is `task-resolve:onEnter:4` (0944 inserted the drift probe at `:2`) | `task-resolve:onEnter:2` | index corrected; drift-probe row added |
| 4 | `learnings-validate` (0986), `repair` (0871/0986), `feature-verify` (0915) are shell programs with no row | absent | 3 rows added |

**Verified clean (no edit needed)** — each backed by a command, not by reading:
- `docs/04_DESIGN.md` — zero wrap-up references (`rg -n -i 'wrapup|doc-tripwire'` → no match); no satellite pointer/title/state changed, so §6.5 requires no index edit.
- `docs/03_ARCHITECTURE.md` — wrap-up appears only generically (`:940`, `:1102`); no state or var inventory to sync.
- `docs/00_ADR.md` — no T1 trigger: additive state + trusted var reusing an existing runner and the existing `featureGateCmd` precedent is not a §6.1 architectural choice; ADR-051 surface unchanged; ADR-115 composition gate stayed green (task receipt).
- `docs/design/lifecycle-projection-integrity.md` and `docs/design/e2e-workflow-for-system-development.md` — already carry the 1037 `docTripwireCmd` inventory row, state contract, required-actions row, diagram and blocking-FAIL rule.
- No other `docs/design/*` enumerates wrap-up states (`rg -n 'learnings-append|doc-tripwire|metrics-record' docs/design/*.md`).

**Residual drift — outside this prompt's scope, needs its own route**
- `plugins/sp/skills/spur-dev/references/cross-cutting.md:652,667` — still names the retired `learning-capture` state as the writer of `.spur/memory/learnings.md` (now `learnings-append`).
- `docs/help/how_to_use_dev_slash_commands_for_daily_software_development.md:319` and `docs/help/how_to_use_spur_for_daily_software_development.md:523` — same stale `learning-capture` in the wrap-up chain.
- `docs/design/workflow-shell-ownership.md`'s global `(67 programs)` heading is a dated measurement (68 rows before this edit) and the `task-pipeline` table is an explicit snapshot; a global recount is a separate task, not a wrap edit.

No task/feature corpus was written. The pipeline's own `doc-tripwire` hop gates this edit next.

---

## 2026-10-01 — 1037 · Run repo-wide tripwires on the wrap diff before the wrap commit

### Conventions

- **Trusted project-command vars carry a `TRUSTED CONFIG ONLY` comment and run through `sh -c`.** `docTripwireCmd` sits beside `featureGateCmd` with the same contract; never interpolate untrusted input into either.
- **Shipped workflows stay portable: probe for the project script, never hardcode a Spur-only command.** `docTripwireCmd` checks `package.json` for the `test-repo-wide` script and no-ops elsewhere, because `.spur/config.yaml` has no workflow-var surface for a project to override.
- **Status truth lives in a run-scoped file, not the shell exit code** (0783 R4 pattern): the action always exits 0 and writes `PASS`/`FAIL` to `.spur/run/<runId>-…status`; guards read the file.
- **Declare the FAIL edge before the PASS edge**, or a failed gate can be absorbed by the permissive edge. A missing status must match neither edge and follow the engine's no-match path — confirm it ends at `failed`, not `done` (`state-machine.ts:175-177`).
- **An additive workflow hop is not an ADR.** A new state plus a var that reuses an existing check runner and an existing trusted-config precedent is not a §6.1 architectural choice: no `00_ADR.md` entry, no ADR-115 budget amendment (the composition gate stayed green).
- **Regenerate the generated bundle in the same change:** `bun run --filter @gobing-ai/spur build:bundle` → `apps/cli/config/` (gitignored). Bundle parity is asserted by the version pin at identical lines.

### Errors fixed / failure modes removed

- **A guard on `doc-sync` cannot coexist with its `contract-violation → repair` edge**, which needs the agent result. The tripwire therefore sits where both doc-sync exits converge (`learnings-append`, `repair`), before `metrics-record`/`feature-transition` mutate state — and the no-doc-sync fast path (`task-resolve → metrics-record`) deliberately skips it.
- **Repo-wide tripwires could not see the wrap's own doc edits.** `repo-wide-tests/` runs only inside `spur-check-feature`; once a wrap edit is committed on a clean tree, working-diff tests (e.g. `adr-supersession` (e), which freezes in-place edits to historical `docs/00_ADR.md` lines) can no longer observe it. The new hop runs the tripwire while the doc-sync diff is still uncommitted.
- **Rejected alternatives worth remembering:** folding the check into `featureGateCmd` would widen ADR-108/D61's feature-scoped gate and runs only *after* `feature-transition` has mutated state; logic in `wrapup-steps.ts` is a different check class and file (that is 1033 R1/R2) and wrapup has no commit step; a doc-evolve prompt rule alone is not deterministic.

### Patterns

- **Test the graph structure, then the behavior.** Structural assertions (state exists, FAIL edge declared before PASS, `learnings-append`/`repair` retargeted, fast path unchanged, default carries the probe plus the trusted-config comment) plus a behavioral check that runs the default command in a temp dir without the script (exit 0 → PASS) and with a script that exits 1 (→ FAIL).
- **Bound the blast radius by observation, not by move:** the change only adds an earlier observation point and moves nothing out of the feature-scoped pass (0872 unchanged).
- **Cost is one `test-repo-wide` per clean doc-sync wrap** — accepted because the suite is a single file with no subset selector; add a selector only when the runtime measurably hurts.

### Gotchas

- **A plan-named evidence artifact is a review finding if absent.** The planned `.spur/run/1037-tripwire-repro.log` was never produced; the reviewer filed it P3 evidence hygiene and the mitigation (behavior tests + the pre-existing ADR test + a live wrap run) had to be argued explicitly. Produce the artifact, or record the accepted mitigation up front.
- **A reviewer's P4 lane is the routing surface for pre-existing drift.** All three P4 findings predated the diff: two were real (`lifecycle-projection-integrity.md` trusted-var inventory missing `docTripwireCmd`; stale `learning-capture` names) and one was not doc drift at all (`iterationBound:10` headroom is YAML-only).
- **`docs/design/workflow-shell-ownership.md` headings count rows, not programs.** `### <workflow> (N compound)` = N rows = that workflow's `onEnter`/`onExit` shell programs, excluding the shared run-start `script-root` resolver (`start:onEnter:0`), which no table classifies. Indices count **all** `onEnter` actions (notes included), so inserting an action renumbers later ones — 0944 pushed the wrap-up route-reason writer from `:2` to `:4`.
- **A moved program leaves a phantom row.** 0986 moved the learnings append out of `doc-sync` into `learnings-append`, but the table kept a `doc-sync:onEnter:1` row that no longer existed; the same table was also missing rows for the drift probe (0944), `learnings-validate`/`repair` (0986/0871) and `feature-verify` (0915). All repaired in this wrap (table re-counted 6 → 10 rows).
- **The doc's global `(67 programs)` heading is a dated measurement**, and the task-pipeline table is an explicit snapshot. Do not re-derive a global count inside a wrap doc-sync: fix the affected workflow table and record the local recount.
- **The wrap doc-sync's repair scope is `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/*`.** Stale `learning-capture` references outside it remain and need their own route: `plugins/sp/skills/spur-dev/references/cross-cutting.md:652,667`, `docs/help/how_to_use_dev_slash_commands_for_daily_software_development.md:319`, `docs/help/how_to_use_spur_for_daily_software_development.md:523`.
- **Bare-name workflow dispatch in a worktree resolves the stale shared-layer copy (ADR-113).** `spur workflow run wrapup-pipeline.yaml` from a worktree probes project/registered `.spur/workflows/` (absent) → shared layer = installed package bundled root = MAIN tree `config/workflows/` — for 1037 that was v6 without the doc-tripwire hop (run `1ddc7fb6` executed it and silently skipped the new state). Worktree runs must pass the explicit relative path (`config/workflows/<file>.yaml`), which bypasses layer resolution; run 2 `50564f3c` did and executed v7.
### Wrapup Drift Repair Summary

Executed `Skill(skill="sp:doc-evolve", args="wrapup")` to audit and reconcile drift across key architecture and design documents following tasks `1024` and `1025` (Feature `E71`), conforming to [docs/99_PROJECT_CONSTITUTION.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/99_PROJECT_CONSTITUTION.md) (§5 T3, §6.1, §6.4, §6.5, §7.2):

1. [docs/00_ADR.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/00_ADR.md):
   - Updated `ADR-131` status to reflect implemented evidence persistence (task `1025`) and in-progress records/disposal (`1026`/`1027`).
   - Updated detail topology pointer from proposed to active in `03 §32`.
   - Bumped frontmatter `version: 1.61.0`, `updated_at: 2026-10-01`.
2. [docs/03_ARCHITECTURE.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/03_ARCHITECTURE.md):
   - Replaced "implementation pending / locations unchanged" in §32 with the active canonical root mapping (`runStoragePaths`: `.spur/run/` scratch, `.spur/memory/evidence/`, `.spur/memory/runs/`), evidence reading precedence (`readVerdictArtifact` reading durable evidence first with scratch fallback), and `migrateRunStorage()` composed into `spur workflow clean`.
   - Explicitly marked remaining work (tasks `1026`/`1027`: retained records/artifacts and scratch disposal).
   - Bumped frontmatter `version: 1.66.0`, `updated_at: 2026-10-01`.
3. [docs/04_DESIGN.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/04_DESIGN.md):
   - Updated satellite index entry for `disposable-run-storage.md` to note evidence migration implemented with records/disposal in progress.
   - Bumped frontmatter `version: 1.87.0`, `updated_at: 2026-10-01`.
4. [docs/design/disposable-run-storage.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/design/disposable-run-storage.md):
   - Updated §1 and §4 to cite task `1024` audit report completion ([docs/reports/2026-09-30-E71-run-storage-ownership.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/reports/2026-09-30-E71-run-storage-ownership.md)) and task `1025` implementation of `migrateRunStorage`, canonical roots, and manifest recording under `.spur/memory/run-storage-migration.json`.
   - Updated frontmatter `updated_at: 2026-10-01`.
5. [docs/design/cli-contracts.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/design/cli-contracts.md):
   - Updated `spur workflow clean` specification to document execution of `migrateRunStorage`, envelope `migration: { dryRun, logsOnly, entries, failures }`, and human summary output.
   - Updated frontmatter `updated_at: 2026-10-01`.
6. **Task & Feature Corpus Invariant:** Zero direct writes to `docs/tasks*` or `docs/features*`.
7. **Verification:**
   - `bun test repo-wide-tests/adr-supersession.test.ts`: 7/7 passed.
   - `bun run test-repo-wide`: 7/7 passed.
   - `bun run test-pre-check`: 50/50 rules passed.
   - `bun run test-post-check`: 2/2 rules passed.
   - `bun run lint`: Biome check clean, TypeScript typecheck clean across all workspaces.

Saved working learnings artifact to: [.spur/run/012bc4dd-daf3-4707-aa5c-8d1d08bd4a96-wrapup-learnings.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/.spur/run/012bc4dd-daf3-4707-aa5c-8d1d08bd4a96-wrapup-learnings.md).

# Working Learnings: Tasks 1024 & 1025 (Feature E71)

### 2026-10-01

#### Task 1024 — Audit run storage ownership and one-off cleanup

- **Conventions:**
  - Audit deliverables with `mutationPolicy: none` deliver a persistent, independently reviewable inventory under `docs/reports/` (e.g., `docs/reports/2026-09-30-E71-run-storage-ownership.md`) without mutating production code or tests.
  - Distinguish registered path-only artifacts from persisted bytes, and tracked task `Testing` coverage from structured proof.
  - Group duplicate references only with an explicit exhaustive location list.
  - Map every candidate to producer, consumers, lifetime (`attempt`, `run`, `recoverable`, `lasting`, `recomputable`), deletion behavior, disposition, task owner, and test.
  - Unmatched or dynamic candidates must be tracked explicitly (X1–X6 in report); never silently classify an unmapped candidate as disposable.

- **Errors fixed:**
  - Scratch receipts referenced as discovery inputs can disappear after planning: regenerate source scans from current code files (`packages/app/src`, `apps/cli/src`, `plugins/sp`, `config/workflows`, etc.) and treat old scratch receipts as optional acceleration rather than prerequisites or completeness thresholds.

- **Patterns:**
  - Scan both literal `.spur/run` and computed joins (`.spur` + `run`, `runDir`, `runRoot`, `runLogDir`, and deletion calls like `rmSync`, `unlinkSync`, `deleteFile`); trace their callers including config-provided paths. Generated CLI config and plugin twins are parity consumers, not editable owners.
  - Pair each deletion site with its lifecycle justification: freshness invalidation, atomic publication cleanup, terminal housekeeping, or unrelated temporary storage.

- **Gotchas:**
  - Lexical discovery counts (e.g., 2378 reference lines, 153 candidate sites) reflect raw scanner hits across tests, comments, and strings; they must not be mistaken for a completeness threshold or a static whitelist.
  - Verifying an audit deliverable requires checking that spot-checked citations resolve in the current tree and that every candidate maps to a concrete disposition.

#### Task 1025 — Persist task and feature evidence outside run scratch

- **Conventions:**
  - Canonical run storage roots must be frozen in a shared internal path helper (`packages/app/src/services/run-storage.ts`: `runStoragePaths(cwd)`) returning `scratchDir` (`.spur/run`), `evidenceDir` (`.spur/memory/evidence`), and `recordsDir` (`.spur/memory/runs`), avoiding configurable storage backends or premature pluggable abstractions.
  - Migration must never delete source files during evidence copy: copy validated bytes atomically, reread and compare digests, and record applied outcomes in `.spur/memory/run-storage-migration.json`. Deletion of completed scratch is separate cleanup work reserved for subsequent tasks.
  - Dry-run mode (`--dry-run`) must perform zero filesystem or database writes.

- **Errors fixed:**
  - Generic migration and reader instructions lacked fixed roots: froze shared paths, fixed-root evidence registration, fail-closed migration, and precise caller/test targets before implementation.
  - Strict rule `no-direct-fs-io` flagged direct fs operations in `packages/app/src/services/run-storage.ts`: resolved via a scoped exemption in `config/rules/strict/runtime-boundaries.yaml` following established precedent for atomic disk persistence cores (`project-registry.ts`, `agent-usage-producer.ts`).

- **Patterns:**
  - Single choke-point reader redirection: redirecting `readVerdictArtifact` in `packages/app/src/services/done-transition-guard.ts` to read `.spur/memory/evidence/` first (with scratch fallback) automatically covers both task status transitions (`task update <wbs> done`) and feature acceptance checks (`feature check`), avoiding duplicate reader changes across multiple services while leaving caller-selected `--verdict-file` intact.
  - Two-file run-record unit: `{runId}.md` and `{runId}.state.json` are treated as an atomic unit during migration; migrating only one file would orphan run state.
  - Injectable seams for testability: `migrateRunStorage` accepts injectable `atomicCopy`, `readRunStatus` (RunDao seam), and `fs`, allowing comprehensive testing of failure injection, live-owner checks, and dry-run behavior on in-memory/temp filesystems without mocking real system state.

- **Gotchas:**
  - Malformed or stale structured evidence must fail closed; it must never fall back to an old PASS or F93 tracked fallback.
  - `--force` on `workflow clean` must never bypass physical storage confinement or active-process protection.
  - `--logs` on `workflow clean` must scope to log-only migration and reclamation, leaving verdicts, receipts, and run pairs untouched.
### Wrapup Drift Repair Summary

Executed `Skill(skill="sp:doc-evolve", args="wrapup")` to audit and reconcile drift across key architecture and design documents following tasks `1024`, `1025`, `1026`, and `1027` (Feature `E71`), conforming to [docs/99_PROJECT_CONSTITUTION.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/99_PROJECT_CONSTITUTION.md) (§5 T3, §6.1, §6.4, §6.5, §7.2):

1. [docs/00_ADR.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/00_ADR.md):
   - Updated `ADR-131` status from in-progress to `Accepted (implemented)` (`2026-09-30`, implemented `2026-10-01`).
   - Updated consequences to record completion across tasks 1024–1027 (evidence migration, direct write of run records/artifacts/sessions to `.spur/memory/runs/`, durable-first verify analytics, and completed-scratch disposal equivalence).
   - Bumped frontmatter `version: 1.62.0`, `updated_at: 2026-10-01`.
2. [docs/03_ARCHITECTURE.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/03_ARCHITECTURE.md):
   - Replaced pending/in-progress text in §32 with the completed architecture: new run records (`.md` and `.state.json`) written directly to `recordsDir` (`.spur/memory/runs/`), registered artifact bytes persisted to `runArtifactsDir` (`.spur/memory/runs/<runId>/artifacts/`) before DAO registration (`persistDurableArtifact`), agent session dirs written to `runSessionsDir` (`.spur/memory/runs/<runId>/agent-sessions/`), history discovery reading the durable root first (`resolveRunRecordDir`, `runSessionAugmentedRoots`), worktree transfer via `carryRunRecordDir`, and dual-root `cleanRunLogs` sweeping scratch and durable roots while preserving active runs.
   - Documented durable-first verify analytics routing (`deriveTaskInput` via `readVerdictArtifact`), git proof inertia (`ensureDurablePlaneIgnored`), retention of all 1024 cleanup census rows, and proven disposal equivalence without per-workflow deletion machinery.
   - Bumped frontmatter `version: 1.67.0`, `updated_at: 2026-10-01`.
3. [docs/04_DESIGN.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/04_DESIGN.md):
   - Updated satellite index entry for `disposable-run-storage.md` (row 82) from in-progress to `(ADR-131; implemented)`.
   - Bumped frontmatter `version: 1.88.0`, `updated_at: 2026-10-01`.
4. [docs/design/disposable-run-storage.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/design/disposable-run-storage.md):
   - Updated frontmatter `status: implemented`, `updated_at: 2026-10-01`.
   - Updated §1 to record full implementation and verification across tasks 1024–1027.
   - Updated §5 and §6 to document decisive disposal equivalence testing (`packages/app/tests/services/run-storage.test.ts:291-419`), retention of all one-off cleanup census rows, and full gate verification pass.
5. [docs/design/cli-contracts.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/design/cli-contracts.md):
   - Updated `spur workflow clean` specification to document dual-root legacy log reclamation sweeping across both durable run records (`.spur/memory/runs/`) and scratch (`.spur/run/`), protecting active runs.
6. **Task & Feature Corpus Invariant:** Zero direct writes to `docs/tasks*` or `docs/features*`.
7. **Verification:**
   - `bun test repo-wide-tests/adr-supersession.test.ts`: 7/7 passed.
   - `bun run test-repo-wide`: 7/7 passed.
   - `bun run test-pre-check`: 50/50 rules passed.
   - `bun run test-post-check`: 2/2 rules passed.
   - `bun run lint`: Biome check clean (1199 files checked), TypeScript typecheck clean across all workspaces.

Saved working learnings artifact to: [.spur/run/0fe80dfd-15d2-48b5-a00c-7cd53c3f9c95-wrapup-learnings.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/.spur/run/0fe80dfd-15d2-48b5-a00c-7cd53c3f9c95-wrapup-learnings.md).

# Working Learnings: Tasks 1024, 1025, 1026 & 1027 (Feature E71)

### 2026-10-01

#### Task 1024 — Audit run storage ownership and one-off cleanup

- **Conventions:**
  - Audit deliverables with `mutationPolicy: none` deliver a persistent, independently reviewable inventory under `docs/reports/` (e.g., `docs/reports/2026-09-30-E71-run-storage-ownership.md`) without mutating production code or tests.
  - Distinguish registered path-only artifacts from persisted bytes, and tracked task `Testing` coverage from structured proof.
  - Group duplicate references only with an explicit exhaustive location list.
  - Map every candidate to producer, consumers, lifetime (`attempt`, `run`, `recoverable`, `lasting`, `recomputable`), deletion behavior, disposition, task owner, and test.
  - Unmatched or dynamic candidates must be tracked explicitly (X1–X6 in report); never silently classify an unmapped candidate as disposable.

- **Errors fixed:**
  - Scratch receipts referenced as discovery inputs can disappear after planning: regenerate source scans from current code files (`packages/app/src`, `apps/cli/src`, `plugins/sp`, `config/workflows`, etc.) and treat old scratch receipts as optional acceleration rather than prerequisites or completeness thresholds.

- **Patterns:**
  - Scan both literal `.spur/run` and computed joins (`.spur` + `run`, `runDir`, `runRoot`, `runLogDir`, and deletion calls like `rmSync`, `unlinkSync`, `deleteFile`); trace their callers including config-provided paths. Generated CLI config and plugin twins are parity consumers, not editable owners.
  - Pair each deletion site with its lifecycle justification: freshness invalidation, atomic publication cleanup, terminal housekeeping, or unrelated temporary storage.

- **Gotchas:**
  - Lexical discovery counts (e.g., 2378 reference lines, 153 candidate sites) reflect raw scanner hits across tests, comments, and strings; they must not be mistaken for a completeness threshold or a static whitelist.
  - Verifying an audit deliverable requires checking that spot-checked citations resolve in the current tree and that every candidate maps to a concrete disposition.

#### Task 1025 — Persist task and feature evidence outside run scratch

- **Conventions:**
  - Canonical run storage roots must be frozen in a shared internal path helper (`packages/app/src/services/run-storage.ts`: `runStoragePaths(cwd)`) returning `scratchDir` (`.spur/run`), `evidenceDir` (`.spur/memory/evidence`), and `recordsDir` (`.spur/memory/runs`), avoiding configurable storage backends or premature pluggable abstractions.
  - Migration must never delete source files during evidence copy: copy validated bytes atomically, reread and compare digests, and record applied outcomes in `.spur/memory/run-storage-migration.json`. Deletion of completed scratch is separate cleanup work reserved for subsequent tasks.
  - Dry-run mode (`--dry-run`) must perform zero filesystem or database writes.

- **Errors fixed:**
  - Generic migration and reader instructions lacked fixed roots: froze shared paths, fixed-root evidence registration, fail-closed migration, and precise caller/test targets before implementation.
  - Strict rule `no-direct-fs-io` flagged direct fs operations in `packages/app/src/services/run-storage.ts`: resolved via a scoped exemption in `config/rules/strict/runtime-boundaries.yaml` following established precedent for atomic disk persistence cores (`project-registry.ts`, `agent-usage-producer.ts`).

- **Patterns:**
  - Single choke-point reader redirection: redirecting `readVerdictArtifact` in `packages/app/src/services/done-transition-guard.ts` to read `.spur/memory/evidence/` first (with scratch fallback) automatically covers both task status transitions (`task update <wbs> done`) and feature acceptance checks (`feature check`), avoiding duplicate reader changes across multiple services while leaving caller-selected `--verdict-file` intact.
  - Two-file run-record unit: `{runId}.md` and `{runId}.state.json` are treated as an atomic unit during migration; migrating only one file would orphan run state.
  - Injectable seams for testability: `migrateRunStorage` accepts injectable `atomicCopy`, `readRunStatus` (RunDao seam), and `fs`, allowing comprehensive testing of failure injection, live-owner checks, and dry-run behavior on in-memory/temp filesystems without mocking real system state.

- **Gotchas:**
  - Malformed or stale structured evidence must fail closed; it must never fall back to an old PASS or F93 tracked fallback.
  - `--force` on `workflow clean` must never bypass physical storage confinement or active-process protection.
  - `--logs` on `workflow clean` must scope to log-only migration and reclamation, leaving verdicts, receipts, and run pairs untouched.

#### Task 1026 — Retain run records sessions and artifacts outside scratch

- **Conventions:**
  - Retained terminal run-record pairs (`.md` and `.state.json`) write directly under `recordsDir` (`.spur/memory/runs/`), preserving authoritative DB status, append order, redaction, and no-log semantics. Readers resolve durable-first with scratch fallback via `resolveRunRecordDir`.
  - Registered lasting artifact bytes must be copied atomically into `recordsDir/<runId>/artifacts/<basename>` before registering the durable reference in the DAO (`persistDurableArtifact` in `run-artifact.ts`). Distinct source paths with unequal sha256 sharing a basename must fail closed.
  - Spur-owned agent session directories write directly to `runSessionsDir` (`recordsDir/<runId>/agent-sessions/<agent>`), with session observer, continuation, and history discovery reading the durable root first (`runSessionAugmentedRoots`).
  - Worktree export (`carryRunRecordDir` in `inline-run-setup.ts`) transfers durable evidence, run records, sessions, and artifacts before worktree removal.
  - Durable persistence plane must remain proof-fingerprint-inert: `ensureDurablePlaneIgnored` appends `.spur/memory/` to `.git/info/exclude` so git-based proof checks (`git add -A`) do not shift mid-run.

- **Errors fixed:**
  - Proof-input fingerprint drift: writing records or sessions to `.spur/memory/` mid-run altered `git add -A` trees in `computeProofInputFingerprint`, breaking task freshness invalidation. Excluded `.spur/memory/` via repo-local `.git/info/exclude`.
  - Missing sibling in run-record migration: if `.md` or `.state.json` is missing its partner, migration records a `missing-required-item` failure in the migration manifest rather than partially migrating an orphaned record.
  - Basename collisions: identical re-registration of an artifact with matching sha256 is idempotent; divergent sha256 on the same basename fails closed to prevent silent overwrite.

- **Patterns:**
  - Subtree unit migration: `migrateRunStorage` joins `<runId>/agent-sessions|artifacts` as per-file units and maps run-scoped receipts (`runId === prefix`) to `ownerRunId`.
  - Dual-root sweeping: `cleanRunLogs` scans both `recordsDir` and `.spur/run/` for `.log` files older than retention days, checking `listActiveRuns()` to protect live runs.
  - Seam extension without forking: task 1026 extended the 1025 `run-storage.ts` engine rather than creating a separate records migration tool.

- **Gotchas:**
  - Worktree gitdirs: in git worktrees, `.git` is a file pointing to the main repo's worktree dir. `ensureDurablePlaneIgnored` catches unwritable or non-directory `.git/info/exclude` paths without failing the run.
  - Strict rule `no-direct-fs-io`: file operations in workflow actions (such as `run-artifact.ts`) must use dynamic imports or scoped exemptions to satisfy strict architecture boundaries.

#### Task 1027 — Verify disposable scratch and reconcile cleanup safeguards

- **Conventions:**
  - Retain all cleanup census sites: one-off cleanups must not be removed without proving their invalidation guarantees are redundant. Delete-before-invoke freshness, expectFile invalidation, staging handoff, atomic publication, history reconciliation, and feature blocked-state cache are all correctness safeguards, not redundancy.
  - Verify analytics (`deriveTaskInput` in `verified-outcome.ts`) must never read lasting evidence from scratch only; it must route through `readVerdictArtifact` to read `.spur/memory/evidence/` first with scratch fallback.
  - Completed scratch must be disposable without requiring per-workflow terminal cleanup machinery (ADR-131 invariant).

- **Errors fixed:**
  - Silent analytics drop on scratch disposal: `deriveTaskInput` previously read `.spur/run/<wbs>-verdict.json` directly. Disposing completed scratch would have silently emptied the verified task population in analytics. Fixed by routing through `readVerdictArtifact` (`done-transition-guard.ts`).
  - Stale expectFile / answer reuse: retaining `agent-run.ts` delete-before-invoke ensures stale answers or expectFiles from prior attempts never satisfy a subsequent dispatch.

- **Patterns:**
  - Decisive disposal-equivalence test: snapshotting verdict acceptance, derived analytics, run record inspection (done/failed/paused terminals), artifact bytes, and session outputs before and after scratch deletion, verifying they remain identical, verifying repeated deletion is a no-op, verifying escaping symlinks leave targets intact, and verifying scratch is recreated on the next gate invocation (`runLightGate`).
  - Census disposition table: closing every inventory row from the 1024 audit report with a concrete rationale for retention (freshness, staging handoff, atomic publication, history-service dual-root scan, feature cache).

- **Gotchas:**
  - Guard precedence preservation: `readVerdictArtifact` applies conservative-false evaluation on absent or malformed artifacts; routing `deriveTaskInput` through it preserved strict guard precedence without circular dependencies.
  - Active run scratch survival: selective disposal of completed runs must never touch files belonging to concurrent active runs (`running|pending|paused|interrupted`).
I have launched `bun run typecheck` to verify the codebase and am waiting for it to complete.
### Doc-Evolve Wrap-Up & Drift Repair

Ran `sp:doc-evolve` (wrapup) for batch tasks `["1024", "1025", "1026", "1027"]` captured from [.spur/run/02fbe212-5d22-4fcb-8f47-c22dd0cf40e0-wrapup-tasks.json](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/.spur/run/02fbe212-5d22-4fcb-8f47-c22dd0cf40e0-wrapup-tasks.json) to audit and repair drift across key authority docs:

1. [docs/00_ADR.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/00_ADR.md):
   - Updated ADR-131 status to `Accepted (implemented)` with completion date `2026-10-01`.
   - Amended Consequence to record full implementation across tasks 1024–1027 (durable evidence, run records, registered artifacts, session roots, durable-first analytics, and completed-scratch disposal equivalence).
   - Bumped frontmatter `version: 1.63.0` per constitution §4.3.
2. [docs/03_ARCHITECTURE.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/03_ARCHITECTURE.md):
   - Updated §32 to reflect the completed durable storage plane (`runStoragePaths`, `recordsDir`, `persistDurableArtifact`, `runSessionsDir`, `resolveRunRecordDir`, `runSessionAugmentedRoots`, dual-root `cleanRunLogs`, and durable-first verify analytics).
   - Streamlined mechanisms and invariants to eliminate task shipment narration per constitution §6.4.
   - Bumped frontmatter `version: 1.67.0` per constitution §4.3.
3. [docs/04_DESIGN.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/04_DESIGN.md):
   - Updated E71 disposable run storage satellite row to `implemented`.
   - Bumped frontmatter `version: 1.88.0` per constitution §4.3.
4. [docs/design/disposable-run-storage.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/design/disposable-run-storage.md):
   - Updated status to `implemented`, refreshed `updated_at: 2026-10-01`.
   - Updated Sections 1, 5, and 6 to record completed census retention, analytics durable routing, and disposal equivalence results.
5. [docs/design/cli-contracts.md](file:///Users/robin/xprojects/spur-new-runall-e71-a0ce/docs/design/cli-contracts.md):
   - Updated `workflow clean` contract to specify dual-root (`.spur/memory/runs/` and `.spur/run/`) log reclamation and evidence migration.
6. **Task/Feature Corpus Preservation:**
   - No direct writes made to task or feature corpus files.
7. **Verification:**
   - `bun run typecheck` passed cleanly across all workspaces.
   - Artifact written to `/Users/robin/xprojects/spur-new-runall-e71-a0ce/.spur/run/02fbe212-5d22-4fcb-8f47-c22dd0cf40e0-wrapup-learnings.md`.

---

# Working learnings

## 2026-10-01

### 1024 — Audit run storage ownership and one-off cleanup (E71)

Sources: `docs/tasks5/1024_audit-run-storage-ownership-and-one-off-cleanup.md`, `docs/reports/2026-09-30-E71-run-storage-ownership.md`; feature E71 (ADR-131).

#### Conventions

- **Audit-only mutation policy:** Tasks dedicated to discovery and classification carry `mutationPolicy: none` — they produce persistent reviewable reports (`docs/reports/2026-09-30-E71-run-storage-ownership.md`) and task evidence without touching product source.
- **Unmatched candidates carried explicitly:** Dynamic, unmatched, or unresolved storage paths are classified into explicit categories (X1–X6) rather than silently assumed disposable or dropped from the census.
- **Regenerate scans from source rather than relying on planning receipts:** Planning counts are dated discovery observations; execution audits must regenerate fresh scans against current trees to prevent missing paths from upstream refactoring.

#### Errors fixed

- **Silent proof and record loss hazard:** Without an exhaustive, classified inventory, generic run scratch cleaners could delete lasting proof receipts or terminal run records assumed to be ephemeral.
- **Conflation of registered references with persisted bytes:** The audit separated registered path-only artifact references from physically copied durable bytes, and separated tracked markdown Testing coverage from structured JSON proof.

#### Patterns

- **ADR-131 aligned candidate taxonomy:** Every candidate is mapped to producer, artifact family, writer, all consumers, lifetime (`attempt`, `run`, `recoverable`, `lasting`, `recomputable`), deletion behavior, target/disposition, task owner, and regression test.
- **Classified cleanup census:** Every `rmSync`, `unlinkSync`, and `deleteFile` across the codebase was cataloged as freshness invalidation, staging handoff, atomic publication, or legacy retention rather than generic cleanup.

#### Gotchas

- **Lexical counts in brainstorms are not pass thresholds:** Upstream concurrent work or refactorings shift line numbers and counts; verification must verify candidate coverage against classified location sets rather than old lexical totals.
- **Scratch receipts disappear across sessions:** Ephemeral receipts stored in scratch cannot be treated as permanent prerequisites for auditing or verification.

### 1025 — Persist task and feature evidence outside run scratch (E71)

Sources: `docs/tasks5/1025_persist-task-and-feature-evidence-outside-run-scratch.md`, `packages/app/src/services/run-storage.ts`, `packages/app/src/services/done-transition-guard.ts`.

#### Conventions

- **Single choke point for evidence resolution:** Routing all verdict reads through `readVerdictArtifact` (`done-transition-guard.ts`) with durable-first, scratch-fallback resolution ensures all task-transition and feature-check consumers resolve correctly without modifying dozens of individual call sites.
- **Preserve existing public CLI surfaces:** Operator consent was obtained to extend `workflow clean` dry-run and apply behavior with `migrateRunStorage`, exposing a `migration` JSON key while avoiding new public nouns, verbs, or flags (ADR-051).
- **Physical directory confinement:** Durable storage roots (`.spur/memory/evidence` and `.spur/memory/runs`) must enforce strict physical path resolution within the designated project root, rejecting symlink escapes.

#### Errors fixed

- **Scratch-dependent task done transitions:** Task done transitions and feature verifications previously broke when `.spur/run` was removed; persisting structured verdicts under `.spur/memory/evidence/` decoupled verification evidence from scratch lifetime.
- **Destructive migration hazards:** `migrateRunStorage` copies bytes (does not delete), verifies sha256 digests after copy, writes manifest version 1 only on complete success, and fails closed without overwriting divergent targets.

#### Patterns

- **Atomic copy with digest re-verification:** `atomicCopy` writes to a temporary file in the destination directory, re-reads and asserts sha256 equality, and atomically renames to the target path.
- **Two-file atomic record migration:** Terminal `<runId>.md` and `<runId>.state.json` migrate as an atomic unit to avoid partial machine state.
- **Scoped rule exemptions:** Added a scoped Biome/rulesync exemption for `no-direct-fs-io` for the low-level atomic copy engine in `run-storage.ts`, matching existing precedent in `project-registry.ts`.

#### Gotchas

- **Caller-selected `--verdict-file` must remain untouched:** Explicit command-line overrides for verdict paths must not be coerced to the default durable root.
- **Active runs must be preserved:** Live owners (`running`, `pending`, `paused`, `interrupted`) must be skipped during migration and log cleaning to prevent state corruption.

### 1026 — Retain run records sessions and artifacts outside scratch (E71)

Sources: `docs/tasks5/1026_retain-run-records-sessions-and-artifacts-outside-scratch.md`, `packages/app/src/workflow/actions/run-artifact.ts`, `packages/app/src/services/inline-run-setup.ts`.

#### Conventions

- **Persist bytes before registration:** `persistDurableArtifact` physically copies artifact bytes to `.spur/memory/runs/<runId>/artifacts/` before registering durable references in `ArtifactDao` or `CoordinationRunDao`.
- **Git proof-inert durable plane:** Durable run storage under `.spur/memory/runs/` is excluded from git tracking via an idempotent `.git/info/exclude` entry (`ensureDurablePlaneIgnored`), preserving the 0612 fingerprint-inert invariant.
- **Resolution order discipline:** Run record readers resolve via `resolveRunRecordDir` with scratch-first, durable-fallback order, supporting live in-flight scratch inspection while ensuring durable inspection once finalized.

#### Errors fixed

- **Dangling artifact references on scratch disposal:** Previously, registered artifact links pointed directly to `.spur/run/<runId>-*`; clearing scratch produced broken references. Copying bytes to durable storage before DAO registration resolved this lifetime gap.
- **Basename collisions across distinct artifact sources:** Distinct sources sharing identical basenames fail closed on sha256 divergence rather than silently overwriting durable files.
- **Worktree result export dropping run records:** `carryRunRecordDir` transfers the entire durable run record directory before worktree removal, ensuring records survive worktree disposal.

#### Patterns

- **Dual-root log reclamation:** `cleanRunLogs` sweeps both `.spur/run/` and `.spur/memory/runs/` logs based on `workflow.logRetentionDays`, while protecting active runs (`listActiveRuns`).
- **Subtree unit walk:** `classify()` walks `<runId>/agent-sessions` and `<runId>/artifacts` subtrees as per-file units with ownerRunId mapping.

#### Gotchas

- **Truthful missing references (`requireExisting: false`):** Optional missing artifacts retain truthful path-only references without fabricating dummy bytes on disk.
- **Standalone plugin twins:** Bundled plugin surfaces must not import `@gobing-ai/*` value types; dynamic imports in `run-artifact.ts` maintain compliance with `no-direct-fs-io`.

### 1027 — Verify disposable scratch and reconcile cleanup safeguards (E71)

Sources: `docs/tasks5/1027_verify-disposable-scratch-and-reconcile-cleanup-safeguards.md`, `packages/app/src/services/verified-outcome.ts`, `packages/app/tests/services/run-storage.test.ts`.

#### Conventions

- **Freshness invalidations are correctness safeguards, not redundant cleanup:** Delete-before-invoke and expectFile re-verification must be retained to prevent stale receipts from prior runs or retries from falsely satisfying new dispatches.
- **Decisive equivalence testing over mocking:** Proving scratch disposability requires taking real snapshots of verdicts, analytics, run records, artifact bytes, and sessions before and after physical directory removal, rather than mocking post-completion readers.
- **No automatic per-workflow terminal deletion:** ADR-131 forbids per-workflow cleanup machinery; cleanup is owned exclusively by explicit housekeeping (`workflow clean`) and external disposal.

#### Errors fixed

- **Analytics lasting reader in scratch:** `deriveTaskInput` in `verified-outcome.ts` read verify verdicts directly from `.spur/run/<wbs>-verdict.json`, causing verified task counts to drop to zero after scratch disposal. Fixed by routing through `readVerdictArtifact` with durable-first resolution.
- **Symlink escape vulnerability:** Confirmed and verified that completed scratch disposal cannot follow escaping symlinks or mutate files outside the scratch root.

#### Patterns

- **Decisive snapshot disposal equivalence test:** In an isolated test fixture, complete a full workflow run, snapshot acceptance/analytics/records, remove completed scratch, re-verify all readers, repeat removal to prove idempotence, and execute a subsequent gate (`runLightGate`) to verify scratch is recreated seamlessly.
- **Active-run scratch preservation during selective disposal:** Scratch associated with active runs is preserved when completed run scratch is removed.

#### Gotchas

- **Mocked tests conceal scratch dependencies:** Unit tests that mock reader functions mask hardcoded scratch dependencies; real filesystem integration tests are required to expose lasting scratch readers.
- **Stale expectFile reuse:** When dispatching retries, stale expectFiles must be explicitly deleted before invoke to prevent stale PASS reuse.

---

## 2026-10-02

### Task 1053: Harden close-projection sidecar semantics in projectInlineRunClose

- **Conventions:**
  - **Sidecar `.state.json` `ok` semantics (0948 R7 / 1053 F3):** `ok: true` records the sidecar projection's write integrity (the `.state.json` file was successfully serialized and atomically renamed), NOT the run outcome. The run outcome lives strictly in `status` (`done` | `failed` | `paused`) and DB `terminal_reason`.
  - **Drop stale error on terminal success:** Any successful terminal projection (`done` | `failed` | `paused`) must purge any prior `error` key (`delete state.error` after `{...prior}` spread; 0948 R7 parity). Stale setup errors or transient errors must never contaminate the terminal sidecar.
  - **Close stdout shape preservation:** Close stdout emission (`closeRun` / `runInlineRunTrace`) retains the exact `{ ok, runId, actionRows? }` shape (0868 finding #1); internal sidecar threading facts like `startedAt` are stripped before emission.
- **Errors fixed:**
  - **F1 (stale error survival):** Spreading `{...prior}` without deleting `error` allowed prior setup errors (e.g. `{ ok: false, error: "stale attach mismatch" }`) to survive into a successful `done` projection (`{ status: "done", ok: true, error: "stale attach mismatch" }`), contradicting the doc comment. Fixed via `delete state.error` post-spread.
  - **F2 (`.tmp` residue):** Rename failure in `projectInlineRunClose` left `${statePath}.tmp` residue in the run directory. Fixed by wrapping write + rename in try/catch and unlinking `temp` in the failure path before rethrowing.
  - **F3 (silent contract ambiguity):** Addressed undocumented `ok: true` literal for failed/paused terminal states with explicit in-code contract documentation and tests pinning each terminal status.
  - **F4 (fabricated start time):** When prior sidecar state was missing, projection time `at` was fabricated as `startedAt`. Fixed by threading `runs.started_at` from `closeRun`'s pre-finalize load through optional `context.startedAt`.
- **Patterns:**
  - **Atomic write with cleanup-on-failure:** Wrap `writeFileSync` + `renameSync` in a try/catch, best-effort `unlinkSync(temp)` on failure, and rethrow to preserve outer replay-guidance reporting without leaving temporary residue.
  - **Parameter threading over database coupling:** Keep filesystem utility functions (`projectInlineRunClose`) filesystem-only by threading authoritative DB values from callers (`closeRun`) rather than instantiating DB handles inside fs helpers.
- **Gotchas:**
  - **Vacuous assertions:** Fixtures that assert an error is dropped are vacuous if the seeded prior state never contained an error. Ensure prior-state fixtures explicitly seed failure attributes (`ok: false`, `error: "..."`).
  - **Installed twin synchronization:** Any edit to `packages/app/src/services/inline-run-setup.ts` must be accompanied by rebuilding installed twins (`bun run build:scripts`) and running `bun run script-contract-check`.

---

### Task 1054: Report closeAuditError from the server task transition handler

- **Conventions:**
  - **Server-driven transition error parity:** Server task transitions must log post-commit bookkeeping and close-audit failures symmetrically with CLI warnings via `ctx.logger.error`.
  - **Log-and-continue post-commit failures:** Failures in post-commit audits (`closeAuditError`) and bookkeeping (`bookkeepingError`) are logged at error severity with task identity (`{ wbs, toStatus }`) and CLI replay repair guidance (`spur task record <wbs> --transition <toStatus>`). They never throw, the committed task status stands, and the transport DTO `{ ok: true, data: { wbs, status } }` remains unchanged.
- **Errors fixed:**
  - The server's `task.transition` handler (`apps/server/src/modules/task/handlers.ts`) dropped `guarded.result.closeAuditError` on unforced closes, hiding done close-audit reconciliation failures.
  - `WriteResult` in `packages/app/src/services/planning-write-service.ts` did not declare the optional `closeAuditError?: string` property despite `task-transition.ts` spreading it, creating a latent TS2339 typecheck error when read.
- **Patterns:**
  - **Sibling handler symmetry:** When surfacing adjacent signals (`closeAuditError` beside `bookkeepingError`), reuse identical log message structure, metadata shapes, and actionable CLI repair guidance.
- **Gotchas:**
  - **Object spreads masking undeclared type properties:** Spreading fields into returned result objects can conceal omissions in TypeScript interface declarations until downstream callers attempt to read them.

---

### Task 1055: Emit external-evidence citations from solution-from-diff backfill

- **Conventions:**
  - **External evidence citation format:** Non-repo evidence citations must use the frozen ADR-062 form: `Evidence: @scope/pkg `src/path.ts` line N` (package origin and line outside the backticks, path enclosed in backticks).
  - **Actionable fail-closed gate messages:** When gate rules fail, error messages should emit copy-pasteable canonical replacement text while strictly preserving fail-closed behavior at the same finding code and severity.
- **Errors fixed:**
  - Task check L4 anchor resolution produced unhelpful `L4.anchor-unresolved` error messages when change-maps cited external `@gobing-ai/ts-*` packages using in-repo `` `@scope/pkg/...:line` `` syntax, blocking the done transition.
  - Implement-phase authoring guidance in `plugins/sp/skills/code-implementation/SKILL.md` lacked explicit external evidence formatting rules and negative examples.
- **Patterns:**
  - **Precise error rewriting over heuristic loosening:** Rather than loosening gates or adding complex resolution logic for `node_modules`, retain strictness and teach the author the correct form via regex pattern matching (`^@scope/pkg/...`) that emits the exact required syntax in the error detail.
- **Gotchas:**
  - **Root-cause attribution:** An initial assumption blamed `renderSolutionFromDiff` for emitting invalid citations. Source inspection proved `renderSolutionFromDiff` only emits `+++ b/<path>` repo-relative headers from git diffs; the invalid citations were authored directly by the implement agent in the change-map. Always inspect the true source before altering mechanical backfills.

---

### Task 1056: Classify nested .spur/run citations in persist-out instead of truncating to directory name

- **Conventions:**
  - **Nested evidence classification:** Task-cited `.spur/run/<name>/<rest>` citations are classified through the 0984 R5 `cited-directory:<name>` skip vocabulary during extraction rather than creating a flat file copy obligation for `<name>`.
  - **Zero-budget skips:** Skip classifications in persist-out are deduplicated per directory and do not consume entries against the `MAX_CITED_RUN_FILES` (64) file copy budget.
- **Errors fixed:**
  - `RUN_CITATION_RE` captured only the first path component of `.spur/run/<dir>/<file>` citations because its character set excluded `/`, truncating citations to `<dir>` and treating it as a flat file copy obligation. This caused worktree teardown to fail either with "destination ... is not a regular file" (when `<dir>` was an existing directory) or "missing in both the worktree and the invoking tree".
- **Patterns:**
  - **Captured group over negative lookahead:** In regex matching with greedy character classes (`[A-Za-z0-9._*?<>{}|,…-]*`), avoid using a negative lookahead `(?!/)` because the engine backtracks to a shorter prefix match (e.g. `dir-105` instead of `dir-1056`). Use an explicit second capturing group `(\/[^\s\`]*)?` to detect continuation and classify in application logic.
  - **Classify-not-resolve:** When handling complex or out-of-scope targets (nested subpaths) in flat artifact copy sets, classify and skip them rather than inventing recursive copy, hashing, and conflict resolution mechanisms.
- **Gotchas:**
  - **Teardown blocking on evidence paths:** Citing evidence files in subdirectories under `.spur/run/` in task files will fail worktree teardown unless the persist-out extractor specifically recognises subpaths and classifies them as directory skips.
### Drift Audit and Repair Summary

Executed [`sp:doc-evolve`](file:///Users/robin/.gemini/config/skills/sp-doc-evolve/SKILL.md) (wrapup) across [`docs/00_ADR.md`](file:///Users/robin/xprojects/spur-new/docs/00_ADR.md), [`docs/03_ARCHITECTURE.md`](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md), [`docs/04_DESIGN.md`](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md), and [`docs/design/*`](file:///Users/robin/xprojects/spur-new/docs/design/) for tasks `1053`, `1054`, `1055`, and `1056` ([`.spur/run/a2c2be93-3d0a-4994-9698-2ba5fd506385-wrapup-tasks.json`](file:///Users/robin/xprojects/spur-new/.spur/run/a2c2be93-3d0a-4994-9698-2ba5fd506385-wrapup-tasks.json)).

1. **[`docs/00_ADR.md`](file:///Users/robin/xprojects/spur-new/docs/00_ADR.md) & [`docs/03_ARCHITECTURE.md`](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md):**
   - **Audit:** Tasks 1053–1056 represent bug fixes, contract hardenings, and diagnostic improvements restoring established invariants (ADR-062, ADR-0948, ADR-0984, ADR-131). No new cross-module architectural choices or reversals were introduced ([Constitution §6.1](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L150-L177)). Architecture topology in [`docs/03_ARCHITECTURE.md`](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md#L1195-L1221) §32 remains authoritative without adding per-task shipment narratives ([§6.4](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L191-L196)).

2. **[`docs/04_DESIGN.md`](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md) & Non-UI Satellites:**
   - [`docs/04_DESIGN.md:81`](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md#L81): Updated E7 run-record contract satellite description to implemented status.
   - [`docs/design/run-record-contract.md`](file:///Users/robin/xprojects/spur-new/docs/design/run-record-contract.md): Added the 1051/1053 close projection sidecar baseline ([`projectInlineRunClose`](file:///Users/robin/xprojects/spur-new/packages/app/src/services/inline-run-setup.ts#L1012), stale error drop, `.tmp` cleanup on failure, `ok: true` projection integrity contract, and [`runs.started_at`](file:///Users/robin/xprojects/spur-new/packages/app/src/workflow/action-trace.ts#L299) fallback threading).
   - [`docs/design/disposable-run-storage.md`](file:///Users/robin/xprojects/spur-new/docs/design/disposable-run-storage.md): Documented worktree persist-out extraction-time `cited-directory:<name>` skip classification for nested `.spur/run/<dir>/<file>` citations (task 1056).
   - [`docs/design/planning-record-contracts.md`](file:///Users/robin/xprojects/spur-new/docs/design/planning-record-contracts.md): Documented L4 anchor checking error detail providing canonical external-evidence replacements for `@scope/` anchors (task 1055).
   - [`docs/design/planning-workflow-contracts.md`](file:///Users/robin/xprojects/spur-new/docs/design/planning-workflow-contracts.md): Refined Solution row to describe fail-closed gate diagnostic behavior.
   - [`docs/design/server-side-adjustment-design.md`](file:///Users/robin/xprojects/spur-new/docs/design/server-side-adjustment-design.md): Added post-commit reconciliation (`bookkeepingError`) and close-audit ([`closeAuditError`](file:///Users/robin/xprojects/spur-new/apps/server/src/modules/task/handlers.ts#L118)) error reporting via `ctx.logger.error` in the server `task.transition` handler (tasks 1051, 1054).

3. **Artifact Output:**
   - Written to [`.spur/run/a2c2be93-3d0a-4994-9698-2ba5fd506385-wrapup-learnings.md`](file:///Users/robin/xprojects/spur-new/.spur/run/a2c2be93-3d0a-4994-9698-2ba5fd506385-wrapup-learnings.md).
   - Cleaned stray conversational lines from [`.spur/memory/learnings.md`](file:///Users/robin/xprojects/spur-new/.spur/memory/learnings.md).
   - Task/feature corpus files were not modified.

# Working learnings

## 2026-10-02

### Task 1053: Harden close-projection sidecar semantics in projectInlineRunClose

- **Conventions:**
  - **Sidecar `.state.json` `ok` semantics (0948 R7 / 1053 F3):** `ok: true` records the sidecar projection's write integrity (the `.state.json` file was successfully serialized and atomically renamed), NOT the run outcome. The run outcome lives strictly in `status` (`done` | `failed` | `paused`) and DB `terminal_reason`.
  - **Drop stale error on terminal success:** Any successful terminal projection (`done` | `failed` | `paused`) must purge any prior `error` key (`delete state.error` after `{...prior}` spread; 0948 R7 parity). Stale setup errors or transient errors must never contaminate the terminal sidecar.
  - **Close stdout shape preservation:** Close stdout emission (`closeRun` / `runInlineRunTrace`) retains the exact `{ ok, runId, actionRows? }` shape (0868 finding #1); internal sidecar threading facts like `startedAt` are stripped before emission.
- **Errors fixed:**
  - **F1 (stale error survival):** Spreading `{...prior}` without deleting `error` allowed prior setup errors (e.g. `{ ok: false, error: "stale attach mismatch" }`) to survive into a successful `done` projection (`{ status: "done", ok: true, error: "stale attach mismatch" }`), contradicting the doc comment. Fixed via `delete state.error` post-spread.
  - **F2 (`.tmp` residue):** Rename failure in `projectInlineRunClose` left `${statePath}.tmp` residue in the run directory. Fixed by wrapping write + rename in try/catch and unlinking `temp` in the failure path before rethrowing.
  - **F3 (silent contract ambiguity):** Addressed undocumented `ok: true` literal for failed/paused terminal states with explicit in-code contract documentation and tests pinning each terminal status.
  - **F4 (fabricated start time):** When prior sidecar state was missing, projection time `at` was fabricated as `startedAt`. Fixed by threading `runs.started_at` from `closeRun`'s pre-finalize load through optional `context.startedAt`.
- **Patterns:**
  - **Atomic write with cleanup-on-failure:** Wrap `writeFileSync` + `renameSync` in a try/catch, best-effort `unlinkSync(temp)` on failure, and rethrow to preserve outer replay-guidance reporting without leaving temporary residue.
  - **Parameter threading over database coupling:** Keep filesystem utility functions (`projectInlineRunClose`) filesystem-only by threading authoritative DB values from callers (`closeRun`) rather than instantiating DB handles inside fs helpers.
- **Gotchas:**
  - **Vacuous assertions:** Fixtures that assert an error is dropped are vacuous if the seeded prior state never contained an error. Ensure prior-state fixtures explicitly seed failure attributes (`ok: false`, `error: "..."`).
  - **Installed twin synchronization:** Any edit to `packages/app/src/services/inline-run-setup.ts` must be accompanied by rebuilding installed twins (`bun run build:scripts`) and running `bun run script-contract-check`.

---

### Task 1054: Report closeAuditError from the server task transition handler

- **Conventions:**
  - **Server-driven transition error parity:** Server task transitions must log post-commit bookkeeping and close-audit failures symmetrically with CLI warnings via `ctx.logger.error`.
  - **Log-and-continue post-commit failures:** Failures in post-commit audits (`closeAuditError`) and bookkeeping (`bookkeepingError`) are logged at error severity with task identity (`{ wbs, toStatus }`) and CLI replay repair guidance (`spur task record <wbs> --transition <toStatus>`). They never throw, the committed task status stands, and the transport DTO `{ ok: true, data: { wbs, status } }` remains unchanged.
- **Errors fixed:**
  - The server's `task.transition` handler (`apps/server/src/modules/task/handlers.ts`) dropped `guarded.result.closeAuditError` on unforced closes, hiding done close-audit reconciliation failures.
  - `WriteResult` in `packages/app/src/services/planning-write-service.ts` did not declare the optional `closeAuditError?: string` property despite `task-transition.ts` spreading it, creating a latent TS2339 typecheck error when read.
- **Patterns:**
  - **Sibling handler symmetry:** When surfacing adjacent signals (`closeAuditError` beside `bookkeepingError`), reuse identical log message structure, metadata shapes, and actionable CLI repair guidance.
- **Gotchas:**
  - **Object spreads masking undeclared type properties:** Spreading fields into returned result objects can conceal omissions in TypeScript interface declarations until downstream callers attempt to read them.

---

### Task 1055: Emit external-evidence citations from solution-from-diff backfill

- **Conventions:**
  - **External evidence citation format:** Non-repo evidence citations must use the frozen ADR-062 form: `Evidence: @scope/pkg `src/path.ts` line N` (package origin and line outside the backticks, path enclosed in backticks).
  - **Actionable fail-closed gate messages:** When gate rules fail, error messages should emit copy-pasteable canonical replacement text while strictly preserving fail-closed behavior at the same finding code and severity.
- **Errors fixed:**
  - Task check L4 anchor resolution produced unhelpful `L4.anchor-unresolved` error messages when change-maps cited external `@gobing-ai/ts-*` packages using in-repo `` `@scope/pkg/...:line` `` syntax, blocking the done transition.
  - Implement-phase authoring guidance in `plugins/sp/skills/code-implementation/SKILL.md` lacked explicit external evidence formatting rules and negative examples.
- **Patterns:**
  - **Precise error rewriting over heuristic loosening:** Rather than loosening gates or adding complex resolution logic for `node_modules`, retain strictness and teach the author the correct form via regex pattern matching (`^@scope/pkg/...`) that emits the exact required syntax in the error detail.
- **Gotchas:**
  - **Root-cause attribution:** An initial assumption blamed `renderSolutionFromDiff` for emitting invalid citations. Source inspection proved `renderSolutionFromDiff` only emits `+++ b/<path>` repo-relative headers from git diffs; the invalid citations were authored directly by the implement agent in the change-map. Always inspect the true source before altering mechanical backfills.

---

### Task 1056: Classify nested .spur/run citations in persist-out instead of truncating to directory name

- **Conventions:**
  - **Nested evidence classification:** Task-cited `.spur/run/<name>/<rest>` citations are classified through the 0984 R5 `cited-directory:<name>` skip vocabulary during extraction rather than creating a flat file copy obligation for `<name>`.
  - **Zero-budget skips:** Skip classifications in persist-out are deduplicated per directory and do not consume entries against the `MAX_CITED_RUN_FILES` (64) file copy budget.
- **Errors fixed:**
  - `RUN_CITATION_RE` captured only the first path component of `.spur/run/<dir>/<file>` citations because its character set excluded `/`, truncating citations to `<dir>` and treating it as a flat file copy obligation. This caused worktree teardown to fail either with "destination ... is not a regular file" (when `<dir>` was an existing directory) or "missing in both the worktree and the invoking tree".
- **Patterns:**
  - **Captured group over negative lookahead:** In regex matching with greedy character classes (`[A-Za-z0-9._*?<>{}|,…-]*`), avoid using a negative lookahead `(?!/)` because the engine backtracks to a shorter prefix match (e.g. `dir-105` instead of `dir-1056`). Use an explicit second capturing group `(\/[^\s\`]*)?` to detect continuation and classify in application logic.
  - **Classify-not-resolve:** When handling complex or out-of-scope targets (nested subpaths) in flat artifact copy sets, classify and skip them rather than inventing recursive copy, hashing, and conflict resolution mechanisms.
- **Gotchas:**
  - **Teardown blocking on evidence paths:** Citing evidence files in subdirectories under `.spur/run/` in task files will fail worktree teardown unless the persist-out extractor specifically recognises subpaths and classifies them as directory skips.
### Drift Audit and Repair Summary

Executed [`sp:doc-evolve`](file:///Users/robin/.gemini/config/skills/sp-doc-evolve/SKILL.md) (wrapup) across [`docs/00_ADR.md`](file:///Users/robin/xprojects/spur-new/docs/00_ADR.md), [`docs/03_ARCHITECTURE.md`](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md), [`docs/04_DESIGN.md`](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md), and [`docs/design/*`](file:///Users/robin/xprojects/spur-new/docs/design/) for task `1061` read from [`.spur/run/3f3e8ffc-21bd-46ed-81ff-56fab9d6bbaf-wrapup-tasks.json`](file:///Users/robin/xprojects/spur-new/.spur/run/3f3e8ffc-21bd-46ed-81ff-56fab9d6bbaf-wrapup-tasks.json):

1. **[`docs/00_ADR.md`](file:///Users/robin/xprojects/spur-new/docs/00_ADR.md) & [`docs/03_ARCHITECTURE.md`](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md):**
   - **Audit:** Task 1061 aligns authoring guidance and template comments with established checker semantics in `packages/app/src/services/task-check.ts` and adds isolated canaries. It introduces no new cross-module architectural decisions, schema breaking changes, or reversals ([Constitution §6.1](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L150-L177)). [ADR-062](file:///Users/robin/xprojects/spur-new/docs/00_ADR.md#L685) ("Scenario coverage respects declared task-versus-feature altitude") and [`docs/03_ARCHITECTURE.md:438`](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md#L438) §12.3 remain authoritative without requiring amendment.

2. **[`docs/04_DESIGN.md`](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md) & [`docs/design/*`](file:///Users/robin/xprojects/spur-new/docs/design/):**
   - [`docs/04_DESIGN.md:35`](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md#L35): Pointer to [`design/planning-record-contracts.md`](file:///Users/robin/xprojects/spur-new/docs/design/planning-record-contracts.md) remains unchanged; no ceremonial index edit required ([Constitution §4.5](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L108-L118)).
   - [`docs/design/planning-record-contracts.md:7`](file:///Users/robin/xprojects/spur-new/docs/design/planning-record-contracts.md#L7): Added `1061` to `related` frontmatter.
   - [`docs/design/planning-record-contracts.md:163`](file:///Users/robin/xprojects/spur-new/docs/design/planning-record-contracts.md#L163) (§7.3.1): Documented `ac_numbering: z.literal('task-local').optional()` as the task-local requirement-binding opt-in for `L3.ac-requirement-coverage`, clarified the `ac_altitude` distinction (skipping feature subset checks under DD-09 vs requirement bindings), and added `done_forced`, `done_reason`, and `feature_link_declined` to match `taskFrontmatterSchema`.

3. **Artifact and Corpus Invariants:**
   - Artifact written to [`.spur/run/3f3e8ffc-21bd-46ed-81ff-56fab9d6bbaf-wrapup-learnings.md`](file:///Users/robin/xprojects/spur-new/.spur/run/3f3e8ffc-21bd-46ed-81ff-56fab9d6bbaf-wrapup-learnings.md).
   - Validated against structural gate awk shape (`d+w+b == 3`: date, WBS, bullet).
   - Task and feature corpus files were not modified.

# Working learnings

## 2026-10-02

### Task 1061: Align task AC template with done-gate scenario keying (checkbox ACs key L4.uncovered-task-scenario)

- **Conventions:**
  - **Two-control distinction for task ACs:** `ac_altitude: task-local` controls feature-level traceability (DD-09) by skipping the feature scenario title-subset check. It never waives terminal checklist completion (`L3.unchecked-checklist`), required sections, verdict artifacts, line anchors, or other done gates. `ac_numbering: task-local` controls task-local requirement bindings by opting into the `L3.ac-requirement-coverage` loop.
  - **Preferred task-local AC authoring form:** For regression and task-local work, author `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` in frontmatter.
  - **Enforcement limits of parsed checkbox ACs:** Checkbox rows (`- [ ] AC1 — <title>`) join checklist parsing and feature subset matching, but do not enter the `Scenario:`-only requirement binding loop. They are supported for graduating criteria, but cannot bind task-local requirements.
  - **Legacy freeform bullets:** Raw `- AC1` / `- ACn:` bullets parse as nothing (no subset match, no requirement binding, no box counting). They are legacy unparsed records, not an approved authoring convention to bypass traceability.
  - **Canonical requirements format:** Requirements must use the template checklist format `- [ ] R1. <text>`. Emphasized forms like bold `**R1**` pass format ratio checks but fail requirement-binding extraction.

- **Errors fixed:**
  - Contradictory authoring guidance across the 6 task templates (`config/templates/task/*.md`) and `ac-style-guide.md` where altitude and numbering were conflated, prompting agents to author unparsed freeform AC rows to pass the done gate.
  - Outdated guidance in `ac-style-guide.md` recommending bold requirement heads (`**R1**`), which passed `L3.requirements-format` but failed requirement binding in `task-check.ts`.
  - Stale `AC_PLACEHOLDER` sed pattern in `apps/cli/tests/commands/task.test.ts` (0788 ready-by-default contract test) that expected the old template comment.

- **Patterns:**
  - **Semantic pinning via isolated canaries:** Pin individual checker codes and severities with isolated unit tests (`packages/app/tests/services/task-check.test.ts:2040` "1061 canaries") evaluating exact codes (`L4.uncovered-task-scenario`, `L3.ac-requirement-coverage`, `L3.unchecked-checklist`), avoiding reliance on full-check passes that mask specific rules.
  - **Byte-identical corpus verification:** When updating authoring rules and style guides, run baseline and post-edit checks against real corpus tasks (1053–1056) to ensure no regressions or unexpected finding shifts occur in existing records.
  - **Lockstep template synchronization:** When updating task template instructions across multiple templates (`standard`, `feature-impl`, `issue`, `brainstorm`, `review`, `meta`), ensure all template comment bodies remain byte-identical.

- **Gotchas:**
  - **Transition-target severity escalation:** `L3.unchecked-checklist` emits a warning during intermediate checks, but escalates to an error when checked with `--as done` (`isTransitionTarget ? 'error' : 'warning'`). Declaring `ac_altitude: task-local` does not waive this check.
  - **Regex emphasis mismatches:** `R_ITEM_RE` allowed `[*_]{0,2}` emphasis for format validation, but the requirement-binding extraction regex lacked the emphasis wrapper, causing bolded requirements to silently fail coverage binding.
  - **Multi-copy template drift risk:** AC guidance comments exist in 7 locations (6 templates + style guide) plus test fixtures. Without an automated consistency check (filed as task 1062), any guidance change requires manual lockstep coordination.
### Conclusion & Verification

`sp:doc-evolve` wrap-up audit complete for task batch `["1064"]` (feature `D3`). Drift was detected in owning design satellites reflecting CLI observability output timing and `WorkflowRunLogSink` lifecycle, and repaired per [Constitution §6.5 and §7](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L198-L205).

### Findings & Synchronization (T3 / T9)

1. [docs/00_ADR.md](file:///Users/robin/xprojects/spur-new/docs/00_ADR.md): **No change**. Task 1064 restores existing invariants and fixes an uncommitted-id defect; it establishes no new architectural boundary and reverses no ADR ([Constitution §6.1](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L150-L177)).
2. [docs/03_ARCHITECTURE.md](file:///Users/robin/xprojects/spur-new/docs/03_ARCHITECTURE.md): **No change**. System topology, storage roots, and event bus mechanisms remain as documented in §6.1 and §32 ([Constitution §6.4](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L191-L196)).
3. [docs/04_DESIGN.md](file:///Users/robin/xprojects/spur-new/docs/04_DESIGN.md): **No change**. Satellites own the detailed contracts; index pointers and summaries remain unchanged ([Constitution §4.5](file:///Users/robin/xprojects/spur-new/docs/99_PROJECT_CONSTITUTION.md#L108-L118)).
4. [docs/design/run-record-contract.md](file:///Users/robin/xprojects/spur-new/docs/design/run-record-contract.md#L48-L54): **Updated**. Recorded the 1064 baseline: `WorkflowRunLogSink` lazy file opening (`ensureOpen`) and CLI event-driven header preventing orphan files and uncommitted run IDs.
5. [docs/design/workflow-run-log.md](file:///Users/robin/xprojects/spur-new/docs/design/workflow-run-log.md#L24-L29): **Updated**. Added task 1064 lazy open contract note and updated `related` frontmatter.
6. [docs/design/cli-contracts.md](file:///Users/robin/xprojects/spur-new/docs/design/cli-contracts.md#L710-L718): **Updated**. Clarified that synchronous human `spur workflow run` withholds `Run: <id>` and plan preview until `workflow.run.started` fires.
7. [docs/design/workflow-observability.md](file:///Users/robin/xprojects/spur-new/docs/design/workflow-observability.md#L85-L91): **Updated**. Documented `workflow.run.started` emission gate for foreground run header and plan preview.

Task/feature corpus files were preserved without modification.

Target artifact written to [.spur/run/d9511f50-a9f7-47b7-b74d-a0d7cb7c490b-wrapup-learnings.md](file:///Users/robin/xprojects/spur-new/.spur/run/d9511f50-a9f7-47b7-b74d-a0d7cb7c490b-wrapup-learnings.md).

---

## 2026-10-02 — 1064 (feature D3)

### Errors fixed
- **Pre-row workflow run ID leakage:** `spur workflow run` printed `Run: <id>` and plan preview synchronously before invoking the engine service. Any failure during pre-engine setup (such as `--vars` leaving declared variables unset) threw an error after the ID was displayed, causing subsequent `spur workflow trace <id>` calls to fail with `Run not found`.
- **Eager empty log sink creation:** `WorkflowRunLogSink` constructor eagerly executed `mkdirSync` and `openSync(<id>.md, 'a')`, leaving orphan 0-byte `.md` files in `.spur/memory/runs/` whenever pre-row validation or initialization aborted before persistence.

### Conventions
- **Committed-row ordering invariant:** Every run-id-bearing side effect on the synchronous CLI execution path (`Run: <id>` stdout header, plan preview, `<id>.md`, `<id>.state.json`) must be downstream of `workflow.run.started`, which is only emitted after `createRun` commits the run row to SQLite.
- **Prevent rather than clean up:** Prefer deferring side-effect creation until after commit boundaries rather than attempting rollback/cleanup branches on catch, which fail to cover external process kills (SIGINT/SIGTERM/OOM).
- **Lazy record sink initialization:** Observability file sinks should defer directory creation and file descriptor acquisition to the first emitted event via an `ensureOpen()` helper with an `openFailed` latch for failure isolation.

### Patterns
- **Latched event subscription:** When subscribing to bus events that may emit duplicate projections or lack single-fire primitives, guard handler actions with a local boolean latch (e.g. `headerPrinted`) to preserve single-invocation execution.
- **In-process CLI testing across invocations:** Multi-command lifecycle tests (`run` followed by `trace`) using in-process `main()` must configure a file-backed SQLite database in a temp project rather than `:memory:`, because separate `main()` invocations instantiate distinct database connections.

### Gotchas
- **ADR scope confusion:** ADR-091 governs `--json` contract envelopes, not human-mode error hint strings or line counts.
- **`createRun` vs `workflow.run.started`:** In `ts-dual-workflow-engine`, `RunLifecycle.run` delegates row creation to `persistence.createRun` as its first step; `ObservableWorkflowAdapter` emits `workflow.run.started` only after `createRun` resolves, making that event the authoritative signal of row commitment.
Confidence verification added: **HIGH** for the repair and doc-sync claims, with the evidence table and named limits appended to the artifact at `/Users/robin/xprojects/spur-new-runall-e72-4191/.spur/run/be6a04e9-b951-434f-90e0-1d69f38ec6c8-wrapup-learnings.md`.

Why HIGH, not MEDIUM: every finding was detected mechanically and every repair is a state/date correction (no new semantics), each re-checked by a re-runnable command — `git diff --numstat` (8 lines across the 4 owning docs only), `packages/contracts/src/runs.ts` fields matching the documented `provenance`/`estimated`, route registrations matching the documented table, unchanged CLI verb set, no anchor consumers of the edited heading, and `spur rule run --json` clean. Why not over-claimed: it is a focused §7.1/§7.3 check, not a repo-wide audit; E72's feature transition and the 1071 advisories remain unrepaired by design.

# Wrap-up learnings — batch 1069–1071 (feature E72, Observability Trace tab)

Source: `spur task show` for 1069/1070/1071, the batch commits (`dbc95f3db`, `2907a57ae`,
`0263e94a0`, `ff11e243b`, `a8a317075`, `69b0619f2`), and the wrap `sp:doc-evolve` pass.
Tasks and feature corpus were read-only throughout; all corpus writes stayed CLI-gated.

## 2026-10-04 — 1069 (feature E72) — Serve the run progress projection and run list filters

### Conventions
- One projection, two transports: an HTTP route that serves an existing app projection calls the
  same function with the same context the CLI uses (`projectWorkflowProgress(runId, { db: await ctx.getDb(), projectRoot: ctx.cwd })`). No second projection path and no new service method — this is the default for "expose what the CLI already computes".
- A Hono-served route that must appear in generated OpenAPI is a protocol-level `orpc` **contract-only** `oc.route` (`runsContract.progress` in `packages/contracts/src/runs.ts`); contract paths omit `/api` because `apps/server/src/openapi.ts` sets `servers: /api`, and the handler registers before the `/api/*` OpenAPI handler.
- Degenerate input is rejected at the route before the service is called (malformed `since` → 400 `MALFORMED_SINCE`), mirroring the established `MALFORMED_CURSOR` shape rather than inventing a new error convention.
- Before adding SQL or a column for a filter, read the DAO: `RunDao.traceRows` already bound `workflow` (`workflow_name = ?1`) and `since` (`started_at >= ?3`); the task only plumbed the values through — no DAO, SQL, or schema change.

### Patterns
- Diagnostic-to-status mapping must be **exact, not "diagnostics exist"**: only an `orphan-row` diagnostic maps to 404 `RUN_NOT_FOUND`; `definition-unavailable` and every other non-empty projection stays 200.
- Test the non-degenerate branch positively. The first 404 test only asserted the 404 path, so a regression to `diagnostics.length > 0` would still pass while 404ing real runs; the fix commit added a case locking `definition-unavailable` to 200.

### Gotchas
- T3 satellite sync is easy to miss on a new route: the first commit shipped the route but `docs/design/observability-contracts.md`'s run-store table lacked the `workflow`/`since` filters, `MALFORMED_SINCE`, and the progress route. Review caught it (`dbc95f3db`); treat "new route/filter/error code" as an automatic satellite row diff.

## 2026-10-04 — 1070 (feature E72) — Stamp inline action provenance and project it

### Errors fixed
- **ADR-130 glue budget broke the pre-check, not the suite:** adding `--estimated` pushed `plugins/sp/scripts/inline-run-setup.ts` to 265 lines, past `GLUE_BUDGET_LINES = 250` enforced by `sp-script-placement`. The gate failed before any test ran. Fix: `readInstalledInventory` (which spawns the selected CLI for `workflow show --format todo --json` and unwraps the optional envelope) is not argv glue — it moved to `packages/app/src/services/inline-run-setup.ts`, taking the plugin-layout `localCli` fallback as an input. Script back to 244 lines; same precedent as task 1006 R3.
- **Unsactioned spawn:** the moved walk initially spawned directly; it was corrected to go through the `NodeProcessExecutor` seam (`ff11e243b`), which also keeps `--file` a single argv element.

### Conventions
- Extend an existing seam before adding a column: the provenance stamp rides `ActionTraceBoundary.result` (`action-trace.ts`) into `action_runs.result_json` via `saveActionFinalize(..., boundary.result, boundary.redactor)`. No writer, schema, engine, or migration change — "no new column" was a stated requirement and held.
- A moved app-service export must be registered in `INLINE_RUN_EXPORTS` in `scripts/commands/bundle-plugin-lib.ts`, because the facade↔twin parity test pins every `app.<name>` call site and both twins must export it.
- Generated plugin twins are never hand-edited: `inline-run-setup.mjs` comes from `bun run build:scripts` (`build:plugin-lib` + `superskill script convert sp inline-run-setup.ts`); `script-contract-check` rule 1 re-converts the `.ts` and byte-diffs the twin.
- Batch action writes stay all-or-nothing: every row's types (including `estimated` must be boolean) are validated before the first `recordAction`.

### Patterns
- Never-throwing provenance reader: `readProvenance(result_json)` returns `unknown`/`estimated: false` for null, unparseable JSON, non-`host-reported`, and non-`true` blobs, and pushes no diagnostic. Absent stamp means "no `provenance === 'host-reported'` key", not "null `result_json`" — engine rows and pre-stamp rows are unlabelled, never mislabelled as measured.
- Plug the derived field in at the single attempts build site so the projection has one spread point (`...readProvenance(matchingRow.result_json)`).
- Redaction compatibility is a design input: `defaultActionRedactor` only rewrites `data.stdout`/`data.stderr` for `shell` kind, so the `{provenance, estimated}` record survives byte-exact.

### Gotchas
- **Plugin argv parsing is positional and greedy:** in `inline-run-setup.ts` only `--fingerprint/--action/--close/--decide/--persist-out` are booleans; any other flag consumes the next argv token as its value. A new boolean flag must join the boolean branch or it silently swallows the following argument.
- Gate a flag tightly and refuse the wrong mode: `--estimated` is valid only with `--action` (exit 2 with usage otherwise), so it can never reach the fingerprint/setup paths.
- Blast radius wider than the change map (advisory, accepted): `runInlineRunDecide` records through `runInlineRunTrace({ close: false, ... })`, so `--decide` rows also gained the stamp. The label is truthful (the app runner measures the duration) but no decide-row test pins the payload.
- Pre-existing mode-mixing looseness inherited by the new flag (advisory): `--estimated --action --fingerprint --task-file <f>` exits 0 and silently discards the flag; the same invocation without `--estimated` gives the identical digest. Not a regression, but the `(!action || close)` guard has the same hole.

## 2026-10-04 — 1071 (feature E72) — Build the Observability Trace tab

### Errors fixed
- **Dead surface replaced, not accumulated:** `TasksTab.tsx` (903 lines, unregistered since `df9b03b68`) was deleted and its run parsers, detail panel, and `RunRecordSection` moved into the new `TraceTab.tsx`; its tests and the `components.test.tsx` block went with it.
- **Shell silently dropped the nav intent:** `ObservabilityShell.handleNavigate` only called `setActiveId(intent.tab)`, discarding `runId`/`eventName`, so the pre-existing Summary and Jobs run links never filtered. Keeping the last intent in state and passing it to the active tab (cleared on a manual tab click) fixed Trace, Summary, and Jobs links in one change.

### Conventions
- Update the test that pins a registry's exact contents when the registry changes: `tabs.test.ts` asserted `['summary','system-events','jobs','routing']` and became `[...,'trace','routing']`.
- Reuse the shared projection schema on the client (`workflowProgressProjectionSchema.safeParse`) instead of writing a second parser; distinguish 404 ("Run not found") from parse failure ("progress response failed schema validation").
- Wrong-source advisories stay advisories: the deleted tab's per-WBS `/api/runs/by-wbs` fan-out was intentionally not carried forward; the per-task WBS join remains out of scope per the E72 satellite.

### Patterns
- Seeded-filter vs mount fetch race: `SystemEventsTab` seeds `filter.runId`/`debouncedFilter.runId` from the nav intent in an effect, and its `fetchIdRef` stale guard stops the mount-time unfiltered response from overwriting the filtered one.
- Honest live-evidence disclosure: transitions were fixture-only (no run in the DB projected any), the `estimated` badge branch was test-only (no estimated row existed), paging was component-only (3 runs, no >50 dataset), and clipboard copy was not live-verifiable. Each limit is named in Testing rather than implied as covered.
- Browser verification ran against `spur self serve` on this repo's DB with screenshots under `.spur/run/1071-browser/`.

### Gotchas
- Cross-tab coupling (advisory): importing `formatDuration`/`CopyValueButton` from the sibling `SystemEventsTab.tsx` makes one tab depend on another for helpers that own no System Events concept; leaf modules (`observability/format.ts`, `CopyValueButton.tsx`) would remove the edge, and `ObservabilityFilters.tsx` is the in-tree precedent.
- `loadMore` is neither joined to the first-page `AbortController` nor keyed to the filter identity, so a filter or time-range change during an in-flight cursor fetch can append superseded rows and republish a stale `nextCursor` (self-heals on the next filter change; same shape as the pre-existing `SystemEventsTab` pager).
- Accessibility: the row toggle exposes `aria-expanded` but no `aria-controls`/region link to the detail it expands.
- Shell-wide overlay occlusion (pre-existing, not this diff): `GlobalAgentBar` (`fixed bottom-4 z-30`) overlaps the detail's last row at short viewports; the fix belongs to the layout shell.
- Doc drift caught in review and left to wrap: promoting the satellite to "implemented" while `docs/04_DESIGN.md:81` still said "proposed" put two owners one line apart. The wrap `sp:doc-evolve` pass owns that refresh.

## 2026-10-04 — wrap `sp:doc-evolve` (batch 1069–1071)

### Conventions
- Repair the conflicting projection, not the authority: `docs/design/run-record-contract.md` already recorded E72 as implemented (2026-10-04) and the route payloads were documented, so the only stale statement was the `docs/04_DESIGN.md` index row ("proposed") — repaired there, with the §4.3 minor version bump (1.89.0 → 1.90.0) and `updated_at` refresh.
- Preserve historical evidence while correcting a stale fact: `run-record-contract.md` §6.3 (the 0598 TasksTab disposition) keeps its original text and gains a marked "**Superseded (2026-10-04, task 1071)**" note instead of being rewritten.
- Refresh `updated_at` on satellites whose content changed in the batch (`run-record-contract`, `cli-contracts`, `observability-contracts` all read `2026-10-02` while edited on `2026-10-04`). Contract-verify treats a lagging date as a metadata finding even when the body is correct.

### Patterns
- Zero-finding claims need commands: 00_ADR and 03_ARCHITECTURE were left untouched because no batch commit added a noun/verb or a boundary — ADR-130 already places Spur logic in `packages/app` behind glue scripts (the 1070 move enforces it), ADR-070 already owns the projection, and 03 §21 documents mechanism without exact shapes. `spur rule run --json` returned 50 rules / 0 findings on the repaired tree.

### Gotchas
- Feature state is tool-owned even when it looks stale: E72 is still `[active]` in the generated index with all three tasks `done`. Closing/transitioning it is a wrap/feature-tool action, never a raw edit — `sp:doc-evolve` reported it instead of touching feature corpus.
- Task files 1069/1070/1071 were already dirty from the pipeline on entry; the wrap diff was scoped to `docs/04_DESIGN.md` and `docs/design/` and left the task records alone.

## Verification — confidence level

**Confidence: HIGH** (drift repair and doc-sync claims for batch 1069–1071).

Basis — each claim is backed by a re-runnable command whose output is reproduced below:

| Claim | Evidence command | Result |
|-------|------------------|--------|
| Repair is bounded to the four owning docs | `git diff --numstat -- docs/04_DESIGN.md docs/design/` | `3/3`, `1/1`, `1/1`, `3/3` — 8 lines, 4 files; no other path touched |
| Corpus writes stayed CLI-gated | `git diff --numstat -- docs/tasks5/` | only the three pre-existing pipeline dirty files; no wrap edit |
| Index state corrected, no residual "proposed" | `rg -n "E72.*proposed\|proposed.*E72" docs/04_DESIGN.md docs/design/ docs/features/INDEX.md` | no matches |
| Documented fields match the wire schema | `sed -n '1,30p' packages/contracts/src/runs.ts` | `workflowActionAttemptSchema` declares `provenance: z.enum(['host-reported','unknown'])` and `estimated: z.boolean()` — same two fields `docs/design/cli-contracts.md` and `run-record-contract.md` name |
| Documented routes match the handler | `rg -n "\.get\(" apps/server/src/modules/runs/index.ts` | `/api/runs`, `/api/runs/by-wbs/:wbs`, `/api/runs/:runId/progress`, `/api/runs/:runId` all present and all documented |
| No new public noun/verb (T1/T3 gate) | `rg -n "\.command\('" apps/cli/src/commands/workflow.ts` | verb set unchanged (validate/run/continue/clean/cancel/list/show/trace/progress) |
| Edited heading has no anchor consumers | `rg -n "run-record-contract\.md#\|#63-tasksab"` | no references |
| Constraint gate clean on the repaired tree | `spur rule run --json` | `ruleCount: 50, findings: []` |
| Frontmatter still matches constitution §4.1 | `rg -n '^authority:' docs/{00,03,04}*.md` | `authoritative` (00), `derived` (03, 04) as required |
| Link target resolves | `test -f docs/design/run-record-contract.md` | OK |

Why not MEDIUM: the findings were detected mechanically (git diff vs satellite text, schema vs doc field list, route table vs handler registration) and each repair is a state/date correction with no new prose or semantics — there is no judgment call left unverified. Why not over-claiming a broader result: this is a **focused** check under §7.1/§7.3, not a repository-wide audit.

Named limits (do not read this HIGH as covering them):

- E72 remains `[active]` in the tool-owned `docs/features/INDEX.md`; the feature transition is a wrap/feature-tool action and was **reported, not repaired**.
- The 1071 advisories are open and untouched by wrap: `loadMore` cursor/filter race, missing `aria-controls`, cross-tab `SystemEventsTab` imports, and the shell-level `GlobalAgentBar` overlay occlusion.
- No live/browser re-run of the Trace tab this pass; the tab's behavior rests on the task's recorded evidence (136 web tests, screenshots under `.spur/run/1071-browser/`).
- `docs/01_PRD.md`, `02_ROADMAP.md`, `05_FEATURES.md`, root `DESIGN.md` and `AGENTS.md` were not edited because no fact they own changed; that is an in-scope non-change, not an audited-clean claim.

### Addendum — second `sp:doc-evolve` pass (single remaining defect repaired)

- **Sweep every path in the batch's changed-doc set, not just the ones you edited.** The first pass refreshed `updated_at` on three satellites it had touched but left `docs/design/workflow-observability.md` at `2026-10-02` while its content had already changed on `2026-10-04` (`8294c326f`, the D5 `WorkflowActionAttempt` provenance block). Repaired here (`updated_at` → `2026-10-04`); no body change needed — the body already matched the interface.
- Detection that finds it: pair each satellite's `updated_at` with `git log -1 --format=%cs -- <file>` over the whole batch diff path list (`git diff --numstat`), not only the files the wrap itself edits. A lagging date is a §4.3 metadata finding even when the body is correct.
- Re-verified after the repair: all four batch satellites now read `2026-10-04` against a `2026-10-04` last content commit; `spur rule run --json` → `ruleCount: 50, findings: []`; docs diff bounded to `docs/04_DESIGN.md` + `docs/design/` (5 files / 9 lines), task and feature corpus untouched.
Doc-evolve wrap pass complete for batch 1069/1070/1071 (feature E72).

**Repairs (constitution §7.2 / §4.3):**
- `docs/04_DESIGN.md:81` — index row `proposed` → `implemented (2026-10-04)`; §4.3 version 1.89.0 → 1.90.0, `updated_at` → 2026-10-04 *(applied by the first pass, verified)*
- `docs/design/run-record-contract.md` §6.3 — marked superseded instead of rewritten; date refreshed
- `docs/design/observability-contracts.md`, `docs/design/cli-contracts.md` — dates refreshed (bodies already in sync)
- `docs/design/workflow-observability.md:6` — **`updated_at: 2026-10-02` → `2026-10-04`** (this pass; content changed in `8294c326f` but the date was missed)
- `docs/00_ADR.md` / `docs/03_ARCHITECTURE.md` — zero findings: no new noun/verb or boundary; ADR-005 (contracts seam), ADR-070 (projection), ADR-130 (glue) already own the batch

**Verification:** all 4 batch satellites show `2026-10-04` against a `2026-10-04` content commit; docs diff bounded to 5 files / 9 lines; `spur rule run --json` → 50 rules, 0 findings; task/feature corpus untouched. Artifact written to `.spur/run/638e808f-e3af-4bed-9d7d-fefcecbe35c7-wrapup-learnings.md`; the same lessons were deduplicated into `.spur/memory/learnings.md` (§8) with one addendum for the missed satellite date.

# Wrap-up learnings — batch 1069–1071 (feature E72, Observability Trace tab)

Source: `spur task show` for 1069/1070/1071, the batch commits (`dbc95f3db`, `2907a57ae`,
`0263e94a0`, `ff11e243b`, `a8a317075`, `69b0619f2`, `8294c326f`, `c68baae18`), and the wrap
`sp:doc-evolve` pass over `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md` and
`docs/design/*`. Tasks and feature corpus were read-only throughout; all corpus writes stayed
CLI-gated.

## 2026-10-04 — 1069 (feature E72) — Serve the run progress projection and run list filters

### Conventions
- One projection, two transports: an HTTP route that serves an existing app projection calls the
  same function with the same context the CLI uses
  (`projectWorkflowProgress(runId, { db: await ctx.getDb(), projectRoot: ctx.cwd })`). No second
  projection path and no new service method — the default for "expose what the CLI already computes".
- A Hono-served route that must appear in generated OpenAPI is a **contract-only** `oc.route`
  (`runsContract.progress` in `packages/contracts/src/runs.ts`); contract paths omit `/api` because
  `apps/server/src/openapi.ts` sets `servers: /api`, and the handler registers before the `/api/*`
  OpenAPI handler.
- Degenerate input is rejected at the route before the service is called (malformed `since` → 400
  `MALFORMED_SINCE`), mirroring the established `MALFORMED_CURSOR` shape rather than inventing a
  new error convention.
- Before adding SQL or a column for a filter, read the DAO: `RunDao.traceRows` already bound
  `workflow` (`workflow_name = ?1`) and `since` (`started_at >= ?3`); the task only plumbed the
  values through — no DAO, SQL, or schema change.

### Patterns
- Diagnostic-to-status mapping must be **exact, not "diagnostics exist"**: only an `orphan-row`
  diagnostic maps to 404 `RUN_NOT_FOUND`; `definition-unavailable` and every other non-empty
  projection stays 200.
- Test the non-degenerate branch positively. The first 404 test only asserted the 404 path, so a
  regression to `diagnostics.length > 0` would still pass while 404ing real runs; the fix commit
  added a case locking `definition-unavailable` to 200.

### Gotchas
- T3 satellite sync is easy to miss on a new route: the first commit shipped the route but
  `docs/design/observability-contracts.md`'s run-store table lacked the `workflow`/`since` filters,
  `MALFORMED_SINCE`, and the progress route. Review caught it (`dbc95f3db`); treat "new
  route/filter/error code" as an automatic satellite row diff.

## 2026-10-04 — 1070 (feature E72) — Stamp inline action provenance and project it

### Errors fixed
- **ADR-130 glue budget broke the pre-check, not the suite:** adding `--estimated` pushed
  `plugins/sp/scripts/inline-run-setup.ts` to 265 lines, past `GLUE_BUDGET_LINES = 250` enforced by
  `sp-script-placement`. The gate failed before any test ran. Fix: `readInstalledInventory` (which
  spawns the selected CLI for `workflow show --format todo --json` and unwraps the optional
  envelope) is not argv glue — it moved to `packages/app/src/services/inline-run-setup.ts`, taking
  the plugin-layout `localCli` fallback as an input. Script back to 244 lines; same precedent as
  task 1006 R3.
- **Unsanctioned spawn:** the moved walk initially spawned directly; it was corrected to go through
  the `NodeProcessExecutor` seam (`ff11e243b`), which also keeps `--file` a single argv element.

### Conventions
- Extend an existing seam before adding a column: the provenance stamp rides
  `ActionTraceBoundary.result` (`action-trace.ts`) into `action_runs.result_json` via
  `saveActionFinalize(..., boundary.result, boundary.redactor)`. No writer, schema, engine, or
  migration change — "no new column" was a stated requirement and held.
- A moved app-service export must be registered in `INLINE_RUN_EXPORTS` in
  `scripts/commands/bundle-plugin-lib.ts`, because the facade↔twin parity test pins every
  `app.<name>` call site and both twins must export it.
- Generated plugin twins are never hand-edited: `inline-run-setup.mjs` comes from
  `bun run build:scripts` (`build:plugin-lib` + `superskill script convert sp
  inline-run-setup.ts`); `script-contract-check` rule 1 re-converts the `.ts` and byte-diffs the twin.
- Batch action writes stay all-or-nothing: every row's types (including `estimated` must be boolean)
  are validated before the first `recordAction`.

### Patterns
- Never-throwing provenance reader: `readProvenance(result_json)` returns `unknown`/`estimated:
  false` for null, unparseable JSON, non-`host-reported`, and non-`true` blobs, and pushes no
  diagnostic. Absent stamp means "no `provenance === 'host-reported'` key", not "null
  `result_json`" — engine rows and pre-stamp rows are unlabelled, never mislabelled as measured.
- Plug the derived field in at the single attempts build site so the projection has one spread point
  (`...readProvenance(matchingRow.result_json)`).
- Redaction compatibility is a design input: `defaultActionRedactor` only rewrites
  `data.stdout`/`data.stderr` for `shell` kind, so the `{provenance, estimated}` record survives
  byte-exact.

### Gotchas
- **Plugin argv parsing is positional and greedy:** in `inline-run-setup.ts` only
  `--fingerprint/--action/--close/--decide/--persist-out` are booleans; any other flag consumes the
  next argv token as its value. A new boolean flag must join the boolean branch or it silently
  swallows the following argument.
- Gate a flag tightly and refuse the wrong mode: `--estimated` is valid only with `--action` (exit 2
  with usage otherwise), so it can never reach the fingerprint/setup paths.
- Blast radius wider than the change map (advisory, accepted): `runInlineRunDecide` records through
  `runInlineRunTrace({ close: false, ... })`, so `--decide` rows also gained the stamp. The label is
  truthful (the app runner measures the duration) but no decide-row test pins the payload.
- Pre-existing mode-mixing looseness inherited by the new flag (advisory):
  `--estimated --action --fingerprint --task-file <f>` exits 0 and silently discards the flag; the
  same invocation without `--estimated` gives the identical digest. Not a regression, but the
  `(!action || close)` guard has the same hole.
- A satellite the batch already edited can still lag its date: `docs/design/workflow-observability.md`
  gained the D5 `provenance`/`estimated` fields in `8294c326f` (2026-10-04) but kept
  `updated_at: 2026-10-02` until the second wrap pass.

## 2026-10-04 — 1071 (feature E72) — Build the Observability Trace tab

### Errors fixed
- **Dead surface replaced, not accumulated:** `TasksTab.tsx` (903 lines, unregistered since
  `df9b03b68`) was deleted and its run parsers, detail panel, and `RunRecordSection` moved into the
  new `TraceTab.tsx`; its tests and the `components.test.tsx` block went with it.
- **Shell silently dropped the nav intent:** `ObservabilityShell.handleNavigate` only called
  `setActiveId(intent.tab)`, discarding `runId`/`eventName`, so the pre-existing Summary and Jobs run
  links never filtered. Keeping the last intent in state and passing it to the active tab (cleared on
  a manual tab click) fixed Trace, Summary, and Jobs links in one change.

### Conventions
- Update the test that pins a registry's exact contents when the registry changes: `tabs.test.ts`
  asserted `['summary','system-events','jobs','routing']` and became `[...,'trace','routing']`.
- Reuse the shared projection schema on the client (`workflowProgressProjectionSchema.safeParse`)
  instead of writing a second parser; distinguish 404 ("Run not found") from parse failure ("progress
  response failed schema validation").
- Wrong-source advisories stay advisories: the deleted tab's per-WBS `/api/runs/by-wbs` fan-out was
  intentionally not carried forward; the per-task WBS join remains out of scope per the E72 satellite.
- Root `DESIGN.md` was correctly left untouched (task 1071 Plan step 6): the tab reuses existing
  tokens/components and introduces no shared UI pattern; §6.9 updates that owner only when shared UI
  rules change.

### Patterns
- Seeded-filter vs mount fetch race: `SystemEventsTab` seeds `filter.runId`/`debouncedFilter.runId`
  from the nav intent in an effect, and its `fetchIdRef` stale guard stops the mount-time unfiltered
  response from overwriting the filtered one.
- Honest live-evidence disclosure: transitions were fixture-only (no run in the DB projected any),
  the `estimated` badge branch was test-only (no estimated row existed), paging was component-only
  (3 runs, no >50 dataset), and clipboard copy was not live-verifiable. Each limit is named in
  Testing rather than implied as covered.
- Browser verification ran against `spur self serve` on this repo's DB with screenshots under
  `.spur/run/1071-browser/`.

### Gotchas
- Cross-tab coupling (advisory): importing `formatDuration`/`CopyValueButton` from the sibling
  `SystemEventsTab.tsx` makes one tab depend on another for helpers that own no System Events concept;
  leaf modules (`observability/format.ts`, `CopyValueButton.tsx`) would remove the edge, and
  `ObservabilityFilters.tsx` is the in-tree precedent.
- `loadMore` is neither joined to the first-page `AbortController` nor keyed to the filter identity,
  so a filter or time-range change during an in-flight cursor fetch can append superseded rows and
  republish a stale `nextCursor` (self-heals on the next filter change; same shape as the pre-existing
  `SystemEventsTab` pager).
- Accessibility: the row toggle exposes `aria-expanded` but no `aria-controls`/region link to the
  detail it expands.
- Shell-wide overlay occlusion (pre-existing, not this diff): `GlobalAgentBar` (`fixed bottom-4
  z-30`) overlaps the detail's last row at short viewports; the fix belongs to the layout shell.
- Doc drift caught in review and repaired at wrap: promoting the satellite to "implemented" while
  `docs/04_DESIGN.md:81` still said "proposed" put two owners one line apart.

## 2026-10-04 — wrap `sp:doc-evolve` (batch 1069–1071)

### Conventions
- Repair the conflicting projection, not the authority: `docs/design/run-record-contract.md` already
  recorded E72 as implemented (2026-10-04) and the route payloads were documented, so the only stale
  statement was the `docs/04_DESIGN.md` index row ("proposed") — repaired there, with the §4.3 minor
  version bump (1.89.0 → 1.90.0) and `updated_at` refresh.
- Preserve historical evidence while correcting a stale fact: `run-record-contract.md` §6.3 (the
  0598 TasksTab disposition) keeps its original text and gains a marked "**Superseded (2026-10-04,
  task 1071)**" note instead of being rewritten.
- Refresh `updated_at` on every satellite whose content changed in the batch. Contract-verify treats
  a lagging date as a metadata finding even when the body is correct.

### Patterns
- Zero-finding claims need commands: 00_ADR and 03_ARCHITECTURE were left untouched because no batch
  commit added a noun/verb or a boundary — ADR-005 already owns the oRPC/contracts type seam,
  ADR-070 already owns the progress projection, ADR-130 already places Spur logic in `packages/app`
  behind glue scripts (the 1070 move enforces it), and 03 §21 documents mechanism without exact
  shapes. Detection: `rg -n "\.command\('" apps/cli/src/commands/` (verb set unchanged),
  `rg -n "^## ADR-.*(oRPC|Contract|OpenAPI|Transport|Thin)" docs/00_ADR.md`,
  `git log -1 --format=%cs -- <doc>` per satellite.

### Gotchas
- Feature state is tool-owned even when it looks stale: E72 remains `[active]` in the generated index
  with all three tasks `done`. Closing/transitioning it is a wrap/feature-tool action, never a raw
  edit — `sp:doc-evolve` reported it instead of touching feature corpus.
- Task files 1069/1070/1071 were already dirty from the pipeline on entry; the wrap diff scoped
  itself to `docs/04_DESIGN.md` and `docs/design/` and left the task records alone.

### Second pass — single remaining defect repaired
- **Sweep every path in the batch's changed-doc set, not just the ones you edited.** The first pass
  refreshed three satellites it had touched but left `docs/design/workflow-observability.md` at
  `2026-10-02` while its content had already changed on `2026-10-04` (`8294c326f`, the D5
  `WorkflowActionAttempt` provenance block). Repaired here (`updated_at` → `2026-10-04`); no body
  change needed — the body already matched
  `packages/app/src/workflow/progress-projection.ts:79-99`.
- Detection: pair each satellite's `updated_at` with `git log -1 --format=%cs -- <file>` over the
  whole batch diff path list (`git diff --numstat`), not only the files the wrap itself edits.
- Re-verified after the repair: all four batch satellites read `2026-10-04` against a `2026-10-04`
  last content commit; `spur rule run --json` → `ruleCount: 50, findings: []`; the docs diff is
  bounded to `docs/04_DESIGN.md` + `docs/design/` (5 files / 9 lines), task and feature corpus
  untouched.

## Verification — confidence level

**Confidence: HIGH** (drift repair and doc-sync claims for batch 1069–1071).

Basis — each claim is backed by a re-runnable command whose result is reproduced below:

| Claim | Evidence command | Result |
|-------|------------------|--------|
| Repair is bounded to the owning docs | `git diff --numstat -- docs/` | `docs/04_DESIGN.md` 3/3; `cli-contracts.md` 1/1; `observability-contracts.md` 1/1; `run-record-contract.md` 3/3; `workflow-observability.md` 1/1 — 5 files, 9 lines; no other doc path touched |
| Corpus writes stayed CLI-gated | `git diff --numstat -- docs/tasks5/ docs/features/` | only the three pre-existing pipeline-dirty task files and the tool-owned feature record/index; no wrap edit |
| Index state corrected, no residual "proposed" | `rg -n "E72.*proposed\|proposed.*E72" docs/04_DESIGN.md docs/design/ docs/features/INDEX.md` | no matches |
| Documented fields match the wire schema | `rg -n "provenance\|estimated" packages/contracts/src/runs.ts docs/design/cli-contracts.md docs/design/run-record-contract.md docs/design/workflow-observability.md` | the schema declares `provenance: z.enum(['host-reported','unknown'])` + `estimated: z.boolean()`, and all three docs name the same two fields |
| Documented routes match the handler | `rg -n "\.get\(" apps/server/src/modules/runs/index.ts` | `/api/runs`, `/api/runs/by-wbs/:wbs`, `/api/runs/:runId/progress`, `/api/runs/:runId` all present and all documented in `observability-contracts.md` |
| No new public noun/verb (T1/T3 gate) | `rg -n "\.command\('" apps/cli/src/commands/ \| wc -l` | 81, unchanged |
| No new architectural decision (T1) | `rg -n "^## ADR-.*(oRPC\|Contract\|OpenAPI\|Transport\|Thin)" docs/00_ADR.md` | ADR-005, ADR-091, ADR-118, ADR-130 — existing owners cover the batch; no append warranted |
| Satellite dates match their content commits | per-file `rg -m1 '^updated_at:'` vs `git log -1 --format=%cs -- <file>` | 00 `2026-10-01`/`2026-10-01`, 03 `2026-10-02`/`2026-10-02`, 04 `2026-10-04`/`2026-10-03`, all four satellites `2026-10-04`/`2026-10-04` — no lagging date |
| Index pointer resolves | `rg -n "run-record-contract.md" docs/04_DESIGN.md` | row 81 points at the existing `docs/design/run-record-contract.md` |
| Constraint gate clean on the repaired tree | `spur rule run --json` | `ruleCount: 50, findings: []` |

Why not MEDIUM: every finding was detected mechanically (git diff vs satellite text, schema vs doc
field list, route table vs handler registration, date vs content commit) and each repair is a
state/date correction with no new prose or semantics — no judgment call is left unverified. Why not
over-claiming a broader result: this is a **focused** check under §7.1/§7.3, not a repository-wide
audit.

Named limits (do not read this HIGH as covering them):

- E72 remains `[active]` in the tool-owned `docs/features/INDEX.md`; the feature transition is a
  wrap/feature-tool action and was **reported, not repaired**.
- The 1071 advisories are open and untouched by wrap: `loadMore` cursor/filter race, missing
  `aria-controls`, cross-tab `SystemEventsTab` imports, and the shell-level `GlobalAgentBar` overlay
  occlusion.
- No live/browser re-run of the Trace tab this pass; the tab's behavior rests on the task's recorded
  evidence (136 web tests, screenshots under `.spur/run/1071-browser/`).
- `docs/01_PRD.md`, `02_ROADMAP.md`, `05_FEATURES.md`, root `DESIGN.md` and `AGENTS.md` were not
  edited because no fact they own changed; that is an in-scope non-change, not an audited-clean
  claim.
- `plugins/sp/skills/spur-dev/references/inline-pipeline-driver.md` was verified to carry the
  `--estimated` contract (lines 345, 348-350, 635-656) but is a plugin reference, outside the
  `docs/` doc-map, so its own metadata was not swept.
# Wrap-up learnings — G72 fleet team-residue cleanup (2026-10-05)

## 1078 — Remove team-era residue from fleet code, contracts and the Board
- A roster that is *declared* (`agent.fleet`) and *derived* has no second carrier to reconcile: deleting the materialization write path removed the only place where a member id could disagree with its declaration.
- Removing an exported shape (`MaterializeResult`, `AgentInstanceStore`) is safest in one pass: delete the type, every call site and its test in the same change, then let the type checker enumerate the survivors.
- Tests that assert *on-disk generated state* are the ones that must be rewritten, not merely re-pointed: they encode the behavior being deleted, so re-deriving them over the new seam is the work, not a fixture fix.

## 1079 — Derive agent instances from agent.fleet, drop the instance store and sync fleet docs
- Precedence is the whole contract of a merge seam: `mergeAgentSpecs` keeps hand-authored specs, lets the declaration win an id clash, and *ignores* a stale `fleet:generated` file — the last rule is what stops an upgraded project's leftover scratch from shadowing config.
- Validating ids at the *read* boundary (`FleetService.specs` → `validateAgentId`) makes the project slug load-bearing in every fixture: `mkdtemp`'s mixed-case suffix is not a valid agent-id prefix, so a fixture must use a fixed lowercase project dir inside the temp parent (four test files needed this).
- A `--worktree` batch cannot see per-tree `.spur/run/` evidence from the invoking tree. The wrap's feature preflight reported 1078's verdict artifact as missing purely because it lives in the invoking tree; the same check run there reported only the genuine scenario gaps. Batch gates that read *prior* tasks' evidence need it carried into the worktree, or they must run after the merge.
- `spur task verdict --from-answer` has a strict answer lint: one `Verdict:` line, one `Confidence:` line, the Req cell must be the bare id (`R1`, never `R1 — text`), and the AC table must be exactly four columns with a single evidence-type token in cell 3.
- The proof digest is captured at quality-gate entry, so any tracked-file change afterwards invalidates it: two post-gate corrections (a doc wording fix and a stale code comment) each cost a `test-recheck` re-entry plus a full `bun run spur-check`. Batch-review cleanups are cheapest *before* the gate.
- `L4.dogfood-missing` (feature-check) fires when a linked task's `## Solution` text matches `/plugins\/sp\//` — for G72 it was tripped by the *generated* `plugins/sp/lib/*.generated.mjs` regenerating from a domain source edit, so a derived artifact alone can demand dogfood evidence before the feature may be marked done.
- `wrapup-steps.ts resolve` writes its refusal to `<runId>-route-reason.txt` (not a `-wrapup-reason` path) and its verdict to `<runId>-wrapup-resolve.status`; a feature preflight refusal aborts the wrap before doc-sync, learnings and metrics.

Added a `## Verification — confidence level` section (**HIGH**) with a claim→command→result table, the "why not MEDIUM / why not broader" rationale, and four named limits. Shape gate re-verified: PASS.

# Wrap-up learnings — G73 cooperative fleet participation (2026-10-05)

## 1080 — Report agent lifecycle from host hooks through spur agent report
- Host hook vocabularies are weaker than the state model. `SessionStart` / `UserPromptSubmit` / `Stop` can only express idle/working, so `blocked` needed a *different* Claude event (`Notification` with the documented `permission_prompt` matcher). Pi has no permission event at all: defer `blocked` for that host instead of inferring it from idle/working, or the strategy will hold a member that is actually waiting.
- Audit which dispatch paths actually stamp an identity env var before a new consumer reads it: `SPUR_SPEC_ID` was set only by the supervisor for persistent members, so a drained `svc.run` member had no fleet identity. The fix was one seam (`setSpecIdEnv` on the role-propagation executor) applied for every spec-id-addressed run — not a second variable.
- Reusing the `system_events` ledger as the state store removed a table: the newest accepted `agent.lifecycle.changed` row for an actor *is* the state. That keeps ADR-086's "runtime state is derived" posture and avoids a second writer for the same fact.
- The monotonic guard is a strict `>` on a nanosecond sequence built as `BigInt(Date.now()) * 1_000_000n + process.hrtime.bigint() % 1_000_000n`; equal timestamps therefore drop, which is the intended stale-report behavior. A read-then-insert guard is TOCTOU (two concurrent reporters can interleave); a `UNIQUE(actor, seq)` index or a conditional INSERT is the upgrade path, not a lock.
- Adding a public verb touches more than help text: the `--json-envelope` census inventory moved 70 → 71. Grep for the inventory test when a verb is registered, or the task-local gate fails late.
- Hook tests must read env through `lib/env` (env-var-hygiene rule), and `plugins/sp/lib/inline-run.generated.mjs` is a tracked artifact the test suite rewrites. Never hand-edit a generated twin — regenerate it, and treat a write after the proof digest as potential post-capture drift.
- UI placement under concurrency: put a badge in the member-row component a sibling task leaves, not in the file another session has uncommitted. Clean-checkout edits to a shared file are cheapest before the gate, not after.

## 1081 — Let a live session join the fleet as a guest occupant after a Codex parity spike
- Guest join cannot be pid-based (TIOCSTI is disabled on Linux 6.2+ and restricted on macOS) and ADR-057 forbids writing an agent's terminal, so participation must be *pull*: `spur agent wait --inbox <id>` plus a session-matched Stop hook. `spur message watch` never exits and cannot be a wait primitive; the new flag returns 0 on pending work and exits 1 on timeout or a not-joined guest — never a hang.
- Three facts, no new table: identity in `coordination_runs`, lease as a `ProjectClaimDao` claim on slot `guest:<id>`, and a `.spur/run/guests/<id>.json` record so a host hook can find the joined session without a CLI call. Record-file discovery is what makes a per-turn hook cheap.
- Retire order is the crash contract: release the lease, return claimed messages to `queued`, mark the row `exited`, then delete the record. Any other order leaves a half-released guest; this order leaves a leaseless guest that the next sweep retires.
- "No claim row" was treated as expired, which is right for the single-process CLI but breaks an in-memory-DB test: each invocation looks expired. Guest E2E coverage needs a file-backed DB to model real behavior — the lease *is* the authority.
- `ProjectClaimDao.claim` only admits an EXPIRED row on conflict, so a same-id rejoin inside a live lease is refused instead of renewed. Accepting that with an explicit exit-2 message is cheaper than a DAO owner-epoch change; renew-on-rejoin belongs to whoever next touches the claim statement.
- Counting only `queued` for the wait predicate means claimed-but-undelivered work keeps the loop waiting. Returning on it would re-dispatch the same message, so the wait is correct and the tradeoff is documented rather than "fixed".
- Parity spikes must answer with a fired event, not a doc: Codex documented the Stop-block contract and implements it in source, but a live `codex exec` turn on 0.160.0 fired `SessionStart`/`UserPromptSubmit` and **not** `Stop`. That made the hook opportunistic and kept delivery on the `wait --inbox` loop; `codex app-server generate-json-schema` containing `TurnCompleted` was enough to record a go for a receipt-based mode without building it.
- Guests stay outside the declaration by construction: role/executor selectors resolve declared members only (so `--role` can never become ambiguous), a guest id colliding with a declared member exits 2, and `spur agent run --spec <guest>` is refused because a guest carries no `requiresCapabilities` attestation.
- The T3/T4 same-change obligation was met for help/matrix/CLI-reference surfaces but missed the owning design satellites and the 04 index: `cli-contracts.md`, `inter-agent-control-plane.md` `§5/§9`, `project-switcher.md` dispatch boundaries and the `04` signature rows were repaired at wrapup. New verbs and DTO fields should be checked against `docs/design/*` in the same commit, not only `docs/help*`.

## Cross-cutting (batch)
- Two tasks, one plane: hook → CLI → ledger → strategy/Board. Neither task introduced a new noun, a new ADR or a new table — the ADRs were recorded before implementation (057 A1, 121 A2) and the decisions held.
- Gates used: `bun run plugin-smoke` PASS, `bun run spur-check` PASS (10119 → 10142 tests), `bun run test-cf` PASS, per-workspace typechecks and `tsc -p plugins/sp/tsconfig.json` clean. The wrapup's own verification was `bun run test-repo-wide` (10 pass), the CLI consistency test (3 pass), `link-check`, and `rule run` with 50 rules / 0 findings.
- Named limits, not hidden: no real Claude Code session fired a `Notification` permission prompt in this environment, so the first `blocked` delivery rests on the documented matcher plus the unit seam; a blocked member with no further reports stays blocked (no TTL, bounded in practice by the next hook); Codex Stop delivery is unverified on that host by live evidence.

## Verification — confidence level

**Confidence: HIGH** (doc-sync drift repair for batch 1080–1081).

Basis — each claim is backed by a re-runnable command; results reproduced below:

| Claim | Evidence command | Result |
|-------|------------------|--------|
| Repair is bounded to the owning docs | `git diff --numstat -- docs/03_ARCHITECTURE.md docs/04_DESIGN.md docs/design/` | 6 files — 03 23/8, 04 7/3, cli-contracts 47/5, inter-agent 42/7, project-switcher 10/2, event-tracking 3/2; `docs/00_ADR.md` 0 lines; no other doc path touched |
| Corpus writes stayed out of the wrap | `stat -f '%Sm %N' docs/tasks5/1080*.md docs/tasks5/1081*.md docs/features/G73*.md docs/features/INDEX.md` | mtimes 07:45–10:01, all before the doc-sync edits (10:09–10:22) — pre-existing pipeline state, not wrap edits |
| Every new surface has an owner | `rg -c '^#### \`spur agent (report\|join\|leave)' docs/design/cli-contracts.md`; `rg -n '\-\-inbox' docs/04_DESIGN.md docs/design/cli-contracts.md` | one combined contract section; `--inbox` present in both the index row and the satellite |
| Stale claims removed | `rg -n 'remain accepted design\|requires a first-class signal, none yet\|AgentInstanceStore.byRole' docs/03_ARCHITECTURE.md docs/design/inter-agent-control-plane.md` | no matches |
| Documented DTO matches the wire schema | `rg -c 'lifecycle\?' packages/contracts/src/fleet.ts` vs `rg -c 'lifecycle' docs/design/project-switcher.md docs/design/inter-agent-control-plane.md` | `memberLifecycleSchema` + `lifecycle?` in the contract; 9 and 8 mentions in the owner docs |
| No new architectural decision (T1) | `bun test repo-wide-tests/adr-supersession.test.ts` | 10 pass / 0 fail; ADR-057 A1, ADR-121 A2, ADR-126 A4 and ADR-132 already own the choices — no append warranted |
| Doc references resolve | anchor resolver over `docs/**/*.md` (explicit `<a id>` ∪ heading slugs) | 3 dangling, all pre-existing (2 historical task files, 1 pre-existing 04→cli-contracts workflow row); 0 introduced |
| Constraint gate clean on the repaired tree | `bun run apps/cli/src/index.ts rule run --json` | `ruleCount: 50, findings: []` |
| Repo-wide tripwires (doc-tripwire parity) | `bun run test-repo-wide` | 10 pass / 0 fail |
| CLI surface ↔ doc parity | `bun test tests/consistency.test.ts` in apps/cli; `bun test apps/cli/tests/init-templates.test.ts` | 3 pass / 24 pass, 0 fail |
| Package link graph intact | `bun scripts/spur-dev.ts link-check` | `link-check OK — no linked @gobing-ai package is serving a stale dist/` |

Why not MEDIUM: every finding was detected mechanically (source registrations vs doc headings, contract schema vs satellite shape, `rg` for stale strings, numstat/mtime for scope) and each repair is a state or description correction with no invented policy — no judgment call is left unverified. Why not over-claiming a broader result: this is a focused §7.1/§7.3 check over the batch's affected owners, not a repository-wide audit.

Named limits (do not read this HIGH as covering them):

- `docs/features/INDEX.md` still shows G73 `[active]` with 1080 `testing` / 1081 `todo` while both tasks are `done`; the feature transition is a wrap/feature-tool action and was **reported, not repaired** (instruction: no task/feature corpus writes).
- The pre-existing `docs/04_DESIGN.md` workflow row anchors `cli-contracts.md#spur-workflow-show-…` against a truncated `<a id>` (missing `--force`, `--answer-text`, `--timeout <ms>`); confirmed against `apps/cli/src/commands/workflow.ts:1064-1072`, left to the H1/0433 owner's wrapup.
- The tasks' own host-delivery limits are unchanged by this repair: no live Claude `Notification` permission prompt fired, `blocked` has no TTL, and Codex `Stop` was not observed on 0.160.0. The doc-sync recorded these; it did not test them.
- `docs/01_PRD.md`, `02_ROADMAP.md`, `05_FEATURES.md`, root `DESIGN.md` and `AGENTS.md` were not edited because no fact they own changed; that is an in-scope non-change, not an audited-clean claim.

## 2026-10-05 — Task 1072 (feature D6) + ts-libs 0102

- **Convention discovered:** a spur-new task blocked on `@gobing-ai/ts-*` must be unblocked **lockstep**. The release bumps every package to one version, so bumping only the needed catalog pin makes the new package resolve a *second* copy of its siblings — the server typecheck then fails on `EventBus` nominal identity ("separate declarations of a private property 'syncHandlers'"). Bump **all** `@gobing-ai/ts-*` catalog entries together (`package.json` `workspaces.catalog`), then `bun install`.
- **Error hit and resolved:** `bun install` refused `^0.5.16` for a package that `npm view` already reported — Bun serves cached registry metadata. `bun pm cache rm` then `bun install`. Also expect npm propagation lag of minutes between the Publish run reporting success and `bun`/`npm view` seeing the version.
- **Error hit and resolved:** `spur task update <wbs> done` needs **two** artifacts, not one: a PASS verdict at `.spur/run/<wbs>-verdict.json` **and** a recorded run-link (`spur task run-link <wbs> --source <id>`). A direct (non-pipeline) implementation records an honest source id rather than faking a pipeline run.
- **Gotcha:** the done probe (`spur task check <wbs> --as done`) fails on *unchecked checklist boxes* in Requirements **and** Plan — flipping them is part of closing the task, not bookkeeping.
- **Gotcha:** new CLI flags need three doc surfaces or the parity gates fail: `docs/help/cmd_<noun>.md`, `docs/help2/<noun>.md`, and (for plugin-owned surfaces) the plugin help tree. `plugins/sp/tests/help-docs-parity.test.ts` gates both trees.
- **Gotcha:** root `bun test` enforces **per-measured-file** 90/90 coverage (lines + functions). Adding an exported function to a measured module fails the gate with `0 fail` in the test count — read the coverage table, not just the pass count.
- **Pattern that worked:** landing the upstream engine change first (ts-libs task 0102, ADR-035) with its own tests, releasing 0.5.16, then implementing the consumer on a real dependency — the failure list written before the code (refusal classes, var precedence, async/dry-run threading) became the E2E assertion set almost verbatim.
- **Pattern that worked:** for a refusal-first feature, assert **side-effect absence** (unchanged `.spur/memory/runs` and `.spur/run` listings) rather than only the exit code; it is what makes "loud and side-effect free" a testable property.
Confidence verification added, and it is **derived from fresh evidence, not asserted**.

## Drift report — confidence (added)

Verification: **HIGH** — all checks passed (Coverage / Mapping / Header / Citations); no deviation, no uncited claim.

- **Coverage** — fresh executions this run: `packages/app/tests/services/{anchor-qualifier,task-transition}.test.ts` 48 pass / 0 fail · `apps/server/tests/workspace-test-isolation.test.ts` 1 pass · `plugins/sp/tests/dogfood-testing/execution-batch-contract.test.ts` 47 pass · `repo-wide-tests/adr-supersession.test.ts` 10 pass · `plugins/sp/tests/wrapup-drift-probe.test.ts` 10 pass. Every §7 item the drift probe flagged was audited.
- **Mapping** — each finding mapped to owner + trigger (`04` satellite → T3; stale frontmatter → §4.3); the out-of-named-scope finding reported, not silently edited.
- **Header** — frontmatter re-read against §4.1/§4.3 for `00`–`05`,`99`; the two stale blocks in the named set repaired.
- **Citations** — every non-obvious claim carries a `path:line` verified this run.
- **First condition denying a higher level:** none. **Residual named, not hidden:** `reasons[]` has no `apps/cli/tests/` assertion — its emitter is source-read (`apps/cli/src/commands/task.ts:1036-1052`) and its runtime shape comes from the task's recorded `--dry-run --json → reasons: 0` run, not from a CLI test.

New evidence that upgraded two items from MEDIUM-to-HIGH after re-execution:
- Corpus repair end state: `rg -l 'PASS artifact at /' docs/tasks*/` → only task 1089's own Background prose, **zero** `done_reason` fields (R3 holds).
- R5 isolation end-to-end: `HOME=$(mktemp -d) (cd apps/server && bun test tests/serve.test.ts)` → 71 pass / 0 fail and **zero** files under the throwaway `HOME` — no `projects.json`, no `slash_commands.json`.

Artifact updated: `.spur/run/a2d6f735-638b-4613-ad6c-2be56e87719d-wrapup-learnings.md` (now carries a `Verification:` line with the four ladders plus a per-learning `(HIGH)`/`(MEDIUM)` tag).

# Working learnings — wrapup a2d6f735 (task 1089)

## Verification — confidence level

Verification: HIGH — all checks passed (Coverage / Mapping / Header / Citations); no deviation, no uncited claim.

- **Coverage** — every §7 item the wrapup drift probe flagged was audited (surface-match reasons consumed from `.spur/run/a2d6f735-638b-4613-ad6c-2be56e87719d-drift-probe.json`), and every learning below is backed by either an executed command this run or a `path:line` re-read this run. Fresh execution: `packages/app/tests/services/{anchor-qualifier,task-transition}.test.ts` 48 pass / 0 fail; `apps/server/tests/workspace-test-isolation.test.ts` 1 pass; `plugins/sp/tests/dogfood-testing/execution-batch-contract.test.ts` 47 pass; `repo-wide-tests/adr-supersession.test.ts` 10 pass; `plugins/sp/tests/wrapup-drift-probe.test.ts` 10 pass.
- **Mapping** — each finding mapped to owner + trigger per the constitution: satellite rows → `04`/T3, frontmatter staleness → §4.3, and the one out-of-named-scope finding (`docs/01_PRD.md`) reported rather than silently edited.
- **Header** — frontmatter contracts re-read and compared against §4.1/§4.3 for `00`,`01`,`02`,`03`,`04`,`05`,`99`; the two stale metadata blocks in the named set repaired.
- **Citations** — every non-obvious claim carries a local `path:line` verified this run; no API/library/version claim is uncited.
- **Residual (named, does not deny HIGH)** — the `reasons[]` key documented in the `migrate-anchors` row is verified by reading its emitter (`apps/cli/src/commands/task.ts:1036-1052`) plus the task's recorded verify run (`spur task migrate-anchors --dry-run --json` → `reasons: 0`, `docs/tasks5/1089_keep-worktree-batch-evidence-references-and-prior-task-evide.md:232`); no test in `apps/cli/tests/` asserts that CLI-level key, so its shape rests on source read + the service-level pins, not on a CLI test. That test gap belongs to the implementing task, not to this doc sync.

## 2026-10-05 — [1089] Keep worktree-batch evidence references resolvable after teardown

Conventions
- **(HIGH)** `done_reason` is tracked corpus, so it records the accepted verdict artifact **relative to the project root** (`dirname(dirname(runDir))`) with POSIX separators; an artifact outside that root is recorded as-is. Evidence: `packages/app/src/services/task-transition.ts:200-221`, `packages/app/src/services/task-transition.ts:311-316`; pinned by the R2 assertions in `packages/app/tests/services/task-transition.test.ts` (fresh run: part of 48 pass).
- **(HIGH)** Two sibling write seams, not one generic one: body sections go through `PlanningWriteService.updateSection`, scalar frontmatter through `PlanningWriteService.updateFrontmatter`. The anchor-qualification pass needed both (`apps/cli/src/commands/task.ts:1024-1035`), and a new frontmatter rule must be wired as `writeField`, not smuggled into the section writer (fresh run: `done_reason normalization in the qualification pass` cases pass).
- **(MEDIUM)** Repair shape for a corpus-wide stale reference: fix the single shared writer, then normalize the existing corpus through the owning CLI verb with `--dry-run` reporting first (`task migrate-anchors`, R3), then pin every repair site with a named test in the same change. Confidence is MEDIUM because the CLI apply over the live corpus was not re-executed this run — only its end state was re-grepped.

Errors fixed / gotchas
- **(HIGH)** `.spur/run/` and `.spur/memory/evidence/` are untracked **per-tree** planes, so a `--worktree` batch starts with none of the invoking tree's verdicts while `preflightFeature` and `runMetrics` resolve evidence relative to their own cwd. Result: an already-`done` linked task reads as missing (`L4.evidence-not-recoverable`, `L4.scenario-unverified`) and its metrics row degrades to `UNKNOWN`. Fix: stage `*-verdict.json` into the worktree with `cp -n` before the FIRST task; only that artifact family travels, so WT-4a identity classification is untouched (`plugins/sp/skills/spur-dev/references/execution-batch.md` § WT-2; fresh run: 47 contract pins pass).
- **(HIGH)** Do not bundle a finding into a fix on the strength of its label alone: `L4.dogfood-missing` is not tree-local — it reads the tracked `docs/dogfood/` directory (`packages/app/src/services/feature-check.ts:288-302`, re-read this run) — so it is a separate gap, not worktree-evidence drift.
- **(HIGH)** Bun applies `[test].preload` from the **nearest** bunfig only — a root `bunfig.toml` does not cover `cd apps/server && bun test`, the command AGENTS.md prescribes. The leak was silent: throwaway serve roots appended to the operator's real `~/.config/spur/projects.json` (unprunable while the directories exist; the 34-root/56-entry counts are task-recorded figures) plus a real `~/.config/spur/slash_commands.json`. Fix: `apps/server/bunfig.toml` mirroring `apps/cli/bunfig.toml`, `SPUR_SLASH_COMMANDS_FILE` isolated beside `SPUR_PROJECTS_FILE` in `tests/setup.ts:79-101`, and a wiring pin (`apps/server/tests/workspace-test-isolation.test.ts`) because nothing else observes the link.
- **(HIGH)** An absolute artifact path in `done_reason` commits one machine's home directory into tracked task files and stops resolving the moment its worktree is deleted. Corpus-wide repairs belong in a CLI verb, never a one-off script: `spur task migrate-anchors --dry-run` must report old→new before any write, and an unwritable file must report `skipped` rather than attempt a second gate-failing write. Verified clean this run — `rg -l 'PASS artifact at /' docs/tasks*/` returns only task 1089's own Background prose, no `done_reason` field.

Verification patterns
- **(HIGH)** Reproduce global-config leaks with the path where it breaks: this run re-executed `HOME=$(mktemp -d) (cd apps/server && bun test tests/serve.test.ts)` → 71 pass / 0 fail and **zero** files written under the throwaway `HOME` (no `.config/spur/projects.json`, no `slash_commands.json`); the same suite run from the repo root writes neither, and `cd apps/desktop && bun test` writes nothing.
- **(HIGH)** A new CLI-visible output key obligates its owning design satellite in the same change (T3): `reasons[]` landed in `apps/cli/src/commands/task.ts` and the plugin reference, but `docs/design/planning-record-contracts.md` was missed. The wrapup drift probe (`plugins/sp/scripts/wrapup-drift-probe.ts`, surface match on `apps/cli/src/commands/**`) is the deterministic catch (10 pins pass fresh); the repair is the two-row satellite sync (verb row + `done_reason` schema row).
- **(MEDIUM)** A design satellite's frontmatter `updated_at`/`version` can drift silently from another task's substantive edit: `docs/00_ADR.md` and `docs/01_PRD.md` were both edited in `600dda990` (2026-10-05) while still carrying `updated_at: 2026-10-04`. Confidence is MEDIUM because only `00_ADR` was repaired in the named scope; `01_PRD` is reported unresolved.
Verification added to the run artifact, following the repo's task-1068 confidence vocabulary (`plugins/sp/skills/code-verification/SKILL.md:363`): exactly one `Confidence: HIGH|MEDIUM|LOW` line, with grounds named, plus a per-claim level table (session-review style, where a level without grounds is not verification).

**Overall level: `Confidence: MEDIUM`**

- **HIGH** — the repaired doc statements match the code (source re-read this run); all 15 `04` → `docs/design` anchors resolve and every index row matches its satellite heading (0 diffs); gates re-run and green (`consistency.test.ts` 3/3, `recommended-pre-check` 50/50, `recommended-post-check` 2/2, `link-check` OK, surface/help parity 24/24); no task/feature corpus in my diff.
- **MEDIUM** — the *negative* coverage claim ("no remaining drift") rests on a heuristic explicit-`<a id>` scan (5 stale/renamed labels, 2 live link targets) over an **unstable tree** — a concurrent session staged/unstaged changes under `packages/**`, `scripts/**`, `docs/features/**` and the task corpus during the audit; and the 1088 timing/budget rows quote that task's prior-pass receipts rather than re-executing them (`@gobing-ai/ts-ai-runner/team-agent-process.ts:96-115` not re-opened).
- **LOW** — the claim that 1090's skipped satellite was the *only* T3 gap in the window; only three recent commits' code-vs-doc pairs were spot-checked, no corpus-wide or full-history sweep.

Artifact: `.spur/run/9e7dfb48-0dca-49fd-8df2-ce9b25de3a7d-wrapup-learnings.md` (135 lines; one `Confidence:` line). Doc repairs unchanged: `docs/04_DESIGN.md`, `docs/design/cli-contracts.md`, `docs/design/planning-workflow-contracts.md`, all unstaged.

# Wrapup Learnings — batch `9e7dfb48` (task 1088, feature G67)

## Verification (this run, 2026-10-05)

Confidence: MEDIUM

Grounds for the level (task 1068 vocabulary): the repaired doc claims are backed by fresh
**executable** evidence and re-read anchors from this run, but the negative coverage claim ("no
other drift remains") is a heuristic scan over a tree another session is actively writing, and the
timing/budget rows inherited from task 1088 quote its prior-pass receipts rather than re-executing
them.

| Claim | Confidence | Grounds (this run unless stated) |
| --- | --- | --- |
| The three doc repairs state what the code does | HIGH | `packages/app/src/services/task-record.ts:716-840` and `apps/cli/src/commands/agent.ts:84-107,1530` re-read; every documented flag re-read from `spur workflow {run,continue,trace} --help` and `spur agent trace --help` |
| Every `04` → `docs/design/*` link resolves and each `04` row matches its satellite heading | HIGH | anchor checker: 15 rows / 0 unresolved, 15/15 heading-text equalities, 0 diffs |
| The edits break no gate | HIGH | `bun test apps/cli/tests/consistency.test.ts` 3 pass/0 fail; `bun run test-pre-check` 50 rules pass; `bun run test-post-check` 2 rules pass; `bun run link-check` OK; `plugins/sp/tests/{cli-surface,help-docs}-parity.test.ts` 24 pass/0 fail |
| No remaining drift in `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/*` | MEDIUM | §7 checklist ran clean this run, but this is a *negative*: the explicit-`<a id>` scan is heuristic (5 stale/renamed labels reported, 2 of them live link targets that still resolve via the explicit id) and the tree is unstable — a concurrent session staged/unstaged changes under `packages/**`, `scripts/**`, `docs/features/**` and the task corpus during the audit |
| 1088 rows quoting exit timings (115–2065 ms; 6412/7160 ms) and the 5000 ms SIGTERM→SIGKILL budget | MEDIUM | quoted from task 1088's verify/review receipts in `docs/tasks5/1088_*.md`; `@gobing-ai/ts-ai-runner` `team-agent-process.ts:96-115` not re-opened and the timings not re-measured this run |
| The 1090 design-satellite skip was the only T3 gap in the recent window | LOW | only recent commits' code-vs-doc pairs (`6826f81d1`, `05704dc50`, `b481d60df`) were spot-checked; no corpus-wide or full-history drift sweep was run |
| Task/feature corpus untouched by this wrapup | HIGH | `git diff --name-only` on the unstaged change set contains no `docs/tasks*` or `docs/features/**` path |

## 2026-10-05 · 1088 — Supervise agent loops: no orphan loops and no duplicate serves per project

### Conventions established (follow these next time)

- **Never default a CLI `--server` to a literal.** Commander options must omit the default so an
  absent value is distinguishable from an explicit one; a resolver runs only when it is absent
  (`apps/cli/src/commands/agent.ts:98`, wired at `:593`/`:616`/`:999`/`:1074`). A literal default
  silently aims at another project's serve.
- **A project's serve is found through the project registry entry for the cwd**, not by probing
  ports: `ProjectRegistry.getByPath(cwd)` → `entry.port > 0` →
  `http://localhost:<port>/api`, with `http://localhost:3000/api` only as the no-live-entry
  fallback.
- **Render the host as the name `localhost`, never the IPv4 literal `127.0.0.1`.** `spur serve`
  binds `Bun.serve({ hostname: options.host })` with `--host` defaulting to `localhost`, which Bun
  resolves to IPv6 `[::1]` only; an IPv4 literal has no listener. A client must resolve the same
  address family the server bound.
- **Every CLI POST to the local serve carries `Origin: <resolved server origin>`.**
  `apps/cli/src/commands/agent.ts:1203`. The serve's hono `csrf()` reads a missing content-type as
  `text/plain` and answers 403, so a lifecycle POST without it can never mutate anything. Do not
  exempt the route — send what a same-origin caller sends.
- **Bind a child's lifetime to its parent from the child side.** A SIGKILLed parent sends no signal,
  so capture `process.ppid` and re-read it on the child's own poll cadence, then abort
  (`startParentWatch`, `apps/cli/src/commands/agent.ts:1530`; installed at `:395`, cleared in the
  existing `finally` at `:401`). `process.ppid` is re-read live in Bun — verified
  `99191 → 1` after the parent was SIGKILLed.
- **Reuse the owner that already exists.** `.spur/server-owner.lock` (1082,
  `packages/app/src/services/project-server-owner.ts:10`) already owns per-project exclusivity; do
  not add a second marker such as `.spur/serve.json`.

### Errors fixed, with the root cause that actually mattered

- **`agent status --json` reported all three specs `stopped` while 15 loops ran.** The root cause was
  neither the registry nor the supervisor: the CLI queried a hard-coded
  `http://localhost:3000/api` (`apps/cli/src/commands/agent.ts:77` before the fix) while serve
  listened on the project's allocated port (3004–3011). A lying read and an unreachable read look
  identical in output — check the URL first when a status surface reports everything empty.
- **`spur agent stop <spec>` could not terminate a live loop at any URL.** Cause: the hono `csrf()`
  403 above, pre-existing and independent of the URL the resolver chose. Two unrelated root causes
  sat behind one symptom pair; split them before designing.
- **A first revision of the resolver reproduced the original symptom** by rendering `127.0.0.1`;
  a live probe showed `TCP [::1]:3011 (LISTEN)` while `127.0.0.1:3011` refused. Caught in P1 review,
  not by unit tests — probe the address family of a freshly started server, do not assume.
- **Orphan loops after a crash were real and unguarded.** Graceful shutdown already reaped loops
  (`apps/server/src/serve.ts:836` `supervisor().stopAll()`); only the crash path was missing.

### Patterns that worked

- **Failure list before implementation.** The Plan named four concrete failures (registry port
  honoured, explicit `--server` wins, no entry → 3000, child exits when its parent is SIGKILLed),
  which made the tests fall out mechanically (`apps/cli/tests/commands/agent-supervision.test.ts`,
  14 focused cases).
- **Re-verify the inherited claim before building on it.** Re-checking against `65d6b3d92` showed
  the duplicate-serve half was already delivered by 1082, so R1 narrowed from "refuse a second
  serve" to "find the right serve" and R3/R4 (stale-marker reclamation, `agent doctor` orphan
  finding) were dropped rather than duplicated.
- **Restate an AC to the contract the code holds, and name both of its terms.** AC2's promise was a
  shutdown-timing claim, not a detection claim: detection is bounded by one poll interval (2000 ms,
  the loop's own `--poll` cadence) while the exit tail depends on the member stop — a fixed 5000 ms
  SIGTERM→SIGKILL budget inside `@gobing-ai/ts-ai-runner`
  (`node_modules/@gobing-ai/ts-ai-runner/src/team-agent-process.ts:96-115`), reached from
  `packages/app/src/services/member-session.ts:304`, whose `stop(): Promise<void>` port takes no
  budget parameter. Measured: 10 per-parent exits in 115–2065 ms; the held-member-turn path
  6412/7160 ms. "Detection-only" was the honest bound.
- **Doc sync in the same commit, not the next one.** 1088 landed code + `03` §17 + the `04` index
  row + `docs/design/cli-contracts.md` + `docs/help*` + the plugin facade reference together
  (`6826f81d1`).

### Gotchas, traps and carried debt

- **`ProjectRegistry.getByPath` is not a read-only lookup**: `list()` calls `healStale`
  (`packages/app/src/services/project-registry.ts:394,529`), which rewrites a port with no live
  listener to 0. A "resolver" therefore has a write side effect; do not call it in a pure path.
- An unreadable/unlockable registry falls back to the 3000 URL **silently** (carried P4) — the
  fallback is correct, the silence is not.
- The lookup is an exact cwd match with no ancestor walk (carried P3).
- The drain-in-flight abort gap is known: the abort resolves `loopSleep`/`waitForWake`
  (`packages/app/src/services/agent-loop-service.ts:127-143,211,504-511`) but is **not** observed
  mid-drain, so the shutdown tail is parent-independent (carried P3, disclosed by the restated AC2).
- `docs/help*/**` and the plugin reference restate the `--server` default as a prose default while
  the commander option declares none; the prose is accurate but reads like a declared default
  (carried P4).

## 2026-10-05 · 1088 (wrapup) — doc-drift audit findings worth keeping

- **A `docs/design/` satellite can go stale while the code commit that changed it passes every
  gate.** Task 1090 replaced the `## Solution` backfill mechanism (`git diff -U0` from a resolved run
  base, `.spur/**` + lockfile excludes, untracked files cited at `:1`, `(no changes detected)` row,
  auto-generated header — `packages/app/src/services/task-record.ts:716-840`) and updated only
  `docs/features/**`; its owning satellite kept saying "backfills a minimal change-map from
  `git diff --name-only`". T3 sync is not enforced by any rule — read the owning satellite when you
  change a behavior it describes.
- **The `04` index links to satellite anchors, so a satellite heading change breaks the index.**
  The workflow command row in `docs/04_DESIGN.md` still carried the pre-`--from`/`--answer-text`/
  `--timeout` heading slug and its own stale flag list; the anchor resolved to nothing. Repair order
  per §6.5: fix the satellite anchor first, then the index row.
- **Explicit `<a id>` stubs are hand-maintained and drift by construction.** They are not equal to
  GitHub's heading slug, and several were stale or misplaced (an `spur-agent-run` anchor sitting
  above the `spur agent trace` heading; `spur-agent-list---json---specs` missing the
  `---server-url` its heading now carries). No rule covers this, so check anchor placement
  mechanically before trusting a link.
- **`04` index completeness is a real obligation**: `spur agent trace` had a full
  `docs/design/cli-contracts.md` section but no `04` row at all — the same defect class 1088 recorded
  for `spur agent status` ("missing since 0897").
- **`consistency.test.ts` verifies nouns/verbs/`--json` only**, never the full flag list, and the CLI
  surface parity suite covers the plugin facade references, not `docs/design/*`. A stale flag
  inventory in `04`/satellites is invisible to every gate — verify documented flags against
  `<noun> <verb> --help`, or against the satellite the index points at.
- **Supervision/resolution mechanisms have no ADR owner** (precedent: 1082's server-owner guard and
  1080/1081's guest occupancy live in `03` §17 + satellites). A bugfix that restores an existing
  contract does not pass §6.1 — record it in `03`/`04`, not `00`.
- **One writer per tree is real.** A concurrent session staged unrelated `packages/**`,
  `scripts/**`, `docs/features/**` and task-corpus changes mid-audit; keep wrapup doc edits to their
  own unstaged files and never `git add`/commit across them.
drift-audit + repair done for tasks 1107–1111. All changes are docs-only; no task/feature corpus touched.

## Drift report (constitution §5/§7)

| doc | code says | doc said | authority | repair |
|---|---|---|---|---|
| `docs/design/planning-workflow-contracts.md` | task-pipeline var `deferQualityGate: "false"` (`config/workflows/task-pipeline.yaml:228`) | Vars inventory omitted it | T3/§6.5 | added to the Vars list w/ default + pointer to the satellite §4 |
| `docs/design/planning-workflow-contracts.md:118` | `test`/`test-recheck` triage guards accept `DEFERRED` when the var is `"true"` (`task-pipeline.yaml:1050-1052`, `:1093-1095`) | "`review` is only ever entered through a full green `qualityGateCmd`" — unconditional | ADR-124 clarification (T1/T3) | qualified with the single opt-in parallel-batch exception |
| `docs/03_ARCHITECTURE.md` §29 | opt-in one integrated full gate per parallel batch, before the deferred sync | §29 described only the per-task corpus-sync deferral | T1 (ADR recorded 2026-10-07) | added one mechanism bullet + link; version 1.69.0 → 1.70.0 |
| `docs/00_ADR.md` | clarification already present at ADR-124 | version 1.65.0 / `updated_at` 2026-10-06 despite the 2026-10-07 amendment | §4.3 metadata | bumped 1.66.0, refreshed date (no entry/number/date touched) |
| `docs/design/{planning-workflow-contracts,planning-record-contracts,workflow-catalogue-refactor}.md` | edited 2026-10-07 by 1108/1109/1111 | `updated_at` 2026-10-05 / 2026-10-05 / 2026-09-26 | §4.3/§7.1 | dates refreshed, `related` extended |
| `docs/04_DESIGN.md`, remaining `docs/design/*` | pointer/title unchanged; no new satellite | — | §4.5 | no delta (verified by grep), left untouched |

Verification: relative-link existence + frontmatter parse on all 5 edited files (clean); `repo-wide-tests/adr-supersession.test.ts` 10 pass; `plugins/sp/tests/wrapup-drift-probe.test.ts` 10 pass; `bun run test-pre-check` 50/50 rules. `git status` shows exactly the 5 intended doc files. Untested: the deferred parallel-batch path itself has no end-to-end batch run (1111's recorded residual risk).

# H15 wrap-up learnings — 2026-10-07 (tasks 1107–1111)

Source: batch list `.spur/run/h15-wrap2-1791408626-wrapup-tasks.json`; evidence from each task's
Solution/Testing/Review sections and commits `3d9ffdce9`, `a64ac29d9`, `f71c91c04`, `fdff97885`,
`c523a3421`.

## 2026-10-07 · 1107 — runall-P1 pilot evidence (docs-only)

Conventions

- Evidence reports label every number `durable` | `transcript` | `projection`; a projection ("~28 min
  saved") is never restated as measured (`docs/reports/i31/1107-runall-p1-pilot.md`).
- A frozen baseline is amended append-only with a dated `## Addendum`, never by editing rows
  (`docs/reports/i31/0912-workflow-baseline.md`: 10 insertions, 0 deletions).
- Corpus writes route through the tool: `spur feature update D62 --section Notes --from-file`, then
  read back with `spur feature show D62 --json`.
- A `partial` verdict is a first-class result; state what it keeps opt-in downstream.

Gotchas

- Merge SHAs are required evidence — the timeline initially omitted 1099's merge SHA and had to be
  re-derived from the git graph (P3).
- Kill attribution: `Subagent timed out after 1800000ms` / `2700000ms` are host subagent
  notifications, not the YAML `implementTimeoutMs`. The numeric coincidence (1800000 = 30 min) is
  arithmetic, not causation (`plugins/sp/skills/spur-dev/references/inline-pipeline-driver.md:600-612`).
  The F3 "cause unknown" row was narrowed, not retired.
- On the host-inline path no independent reviewer exists; record it as a P4 limitation rather than
  claiming review independence.
- A gate that ran before digest capture leaves no `check-receipt.json` — a run-log fact, not report
  content.

## 2026-10-07 · 1108 — `implementTimeoutMs` 30 → 45 min (config + contract)

Conventions

- `config/workflows/task-pipeline.yaml` is the SSOT; `apps/cli/config/workflows/*` is generated by
  `bun run --filter @gobing-ai/spur build:bundle` and read back as the evidence copy — never hand-edited.
- A dispatch-budget change is two-part: move the subprocess default **and** stop discarding the
  operator budget on the inline path where the host accepts a per-dispatch timeout; the pre-dispatch
  record must name which bound is in force (`host timeout <ms> (yaml timeoutMs)` vs
  `(platform subagent limit)`).
- Label a raised default as a reasoned default, not a proven bound (one P1 implement still hit 45 min
  and resumed from the partial tree).

Errors fixed

- `scripts/commands/inline-execution-contract.test.ts` pinned the superseded 0727 sentence and failed
  the first gate run; the R5 dependent list had not named it (P3). Grep the literal string being
  replaced across `scripts/` contract tests, not just the obvious consumers.
- The config default had four dependents: skill-structure assertion, inline-driver contract, hook
  comment, and the `04` step-timeout paragraph — all in the same commit.

Gotchas

- A direct single-var E2E probe was BLOCKED by an independent capability-attestation error on the
  subprocess surface; record it as blocked and let the merge probe + template assertion carry R3.
- Pre-existing flakes under full-suite load: `packages/app/tests/workflow/actions/agent-run.test.ts`
  (one timeout) and `apps/cli/tests/helpers.test.ts:34`.

## 2026-10-07 · 1109 — scoped `task migrate-anchors` + implement-stage repair

Conventions

- Scope an existing pass instead of adding a second repair path: `--wbs` resolves through the task
  locator and hands exactly one path (`AnchorQualifyOptions.files`); absent ⇒ corpus-wide behavior
  stays byte-for-byte.
- Scoping is by the resolver's own file identity, not a filename pattern.
- YAML repair steps sit after the format step and before `test`'s proof capture, and are non-fatal
  (`… --json ; exit 0`) so the done gate still reports what the pass cannot fix.
- A new public CLI flag ships with every help tree in the same commit: `docs/help/cmd_task.md`,
  `docs/help2/task.md`, `plugins/sp/skills/spur-cli/references/tasks/verbs.md` + `tasks.md`
  (help-docs parity gates) plus the `docs/design/planning-record-contracts.md` command table.

Errors fixed

- The unscoped apply rewrote 119 task files corpus-wide on 2026-10-07 — that blast radius is exactly
  why the pipeline could not reuse it unscoped.
- The new YAML action crossed the pipeline-action ratchet 51 → 52; bump it with a change-record
  comment naming the task/R (`packages/app/tests/workflow/pipeline-action-budget.test.ts`).

Gotchas

- Out of scope by design: line drift and `L4.anchor-subject-mismatch` still need the implementer to
  re-anchor; the scoped pass only qualifies unique-basename anchors.
- Test failure cases first: sibling file byte-identical, ambiguous basename reported and untouched,
  unknown wbs exits 1 with empty stdout.
- Real-corpus `--dry-run` is the cheap proof: `task migrate-anchors --wbs 0026 --dry-run --json` →
  `qualified: 4`, one file read.
- Pre-existing, accepted: `fileReports[].wbs` reports the basename, not the WBS.

## 2026-10-07 · 1110 — verify-answer contract + implement briefs as skill gap-fills

Conventions

- Gap-fill into the skill the worker already loads; add no new reference file and no contract prose in
  YAML — YAML comments cite the skill and owning section by path only.
- Classify every brief rule `present` / `missing` / `conflicts`; a conflict resolves in favor of the
  shipped contract (shipped `Verdict: PASS` / `Confidence: HIGH` casing wins; the brief's uppercase
  form is accepted but is not the contract).
- Skill-body budgets are hard: when the body gate rejects growth, relocate the rule into the
  satellite the contract already delegates to and leave a pointer.
- Recover session briefs from the agent transcript with a JSONL reader into `/tmp`; never paste
  transcript content into the repo.

Errors fixed

- R44 body budget blocked growing `plugins/sp/skills/code-verification/SKILL.md` (36_332 B vs
  baselined 35_468). Resolution: rule relocated to `references/verdict-schema.md:141`, 41-byte pointer
  kept, baseline moved 35_468 → 35_509 with the reason recorded in
  `plugins/sp/tests/skill-structure.test.ts`; the deviation from the brief's literal instruction was
  reported (P3).

Gotchas

- Bare `AC<n>` keys fail `ac-identity` on Gherkin AC sections — key the row by the exact feature
  scenario title. This was the one place the brief was actively wrong.
- Anchors must be repo-root-relative from the **first** Solution write; a basename is rejected.
- CLI pin: run Spur through this tree's own entry (`bun apps/cli/src/index.ts`), never a bare `spur`
  on `PATH`, and re-select the execution tree per shell call (cwd does not persist).

## 2026-10-07 · 1111 — opt-in `deferQualityGate` batch gate (ADR-124 clarification)

Conventions

- Invariant change order: `00` first (dated ADR-124 clarification), then the `docs/design` satellite,
  then config/code. The clarification narrows the rejected alternative and keeps its reason; it does
  not silently reverse the decision.
- `DEFERRED` is a distinct token, never `PASS`; only the full tier writes `PASS`. The one full gate
  moves to the integrated base ref over merged slices, before the deferred feature sync.
- Fail closed by default: both triage guards accept `DEFERRED` only while `deferQualityGate = "true"`.
- Re-tier the `test` state, never skip it — it owns the proof-chain entry (ADR-071 digest capture).
- Cite the ADR in the YAML invariant comment so the definition and the decision cannot drift apart.

Errors fixed

- Three test shells plus the inline smoke stub keyed on the literal `"$S" run|recheck` dispatch, which
  silently disabled the smoke; re-keyed on the `M` assignment + `"$RUNNER" "$S" "$M"` (P3).
- The generated plugin-lib type surface needed `runDeferredGate` declared so the standalone twin
  typechecks; bundler regeneration is byte-deterministic.
- `sp-runtime-path` tripped on a comment citing a pipeline path from app code; reworded.

Gotchas

- `--defer-gate` without `--mode parallel` is rejected; sequential and inline batches never set the var.
- The flag ships as a labelled pilot: no end-to-end parallel batch ran with it, and the integrated-gate
  step is pinned, not observed (stated residual risk).
- The gate crossed `qualityGateMaxFixAttempts` on all-flake runs before green — recorded as a bound
  deviation with isolation evidence, not as a pass.
- Adopters must keep the ADR's reason in view: deferral is only acceptable because the light tier
  preserves the per-task early signal and no `PASS` is issued without the integrated full gate.

## Wrap-up doc-drift findings (constitution §5/§7, repaired in this wrap-up)

- Missed same-commit syncs from 1107–1111: `deferQualityGate` was absent from the task-pipeline Vars
  list, and `docs/design/planning-workflow-contracts.md` still asserted "`review` is only ever entered
  through a full green `qualityGateCmd`" unconditionally. Both repaired; the parallel-batch section
  `docs/03_ARCHITECTURE.md` §29 gained the opt-in integrated-gate bullet (T1 follows the ADR).
- Metadata hygiene: 1108/1109/1111 changed satellite content but left `updated_at` at 2026-10-05 /
  2026-09-26, and the ADR-124 clarification left `docs/00_ADR.md` at version 1.65.0 / 2026-10-06.
  Convention (cf. 1.64.0 → 1.65.0 on 2026-10-05): bump the minor version and refresh `updated_at` on
  substantive edits.
- `docs/04_DESIGN.md` needed no edit: all three satellites kept their pointer/title, so §4.5 leaves
  the index alone.
- Detection commands worth reusing: `git show --stat <sha>` per task; `rg -n 'deferQualityGate|defer-gate' docs/`;
  `rg -n 'only ever entered through' docs/`; `rg -n '1800000|2700000|30 min|45 min' docs/`, plus a
  relative-link existence check and a frontmatter parse over the edited files.
- Verification used: `bun test repo-wide-tests/adr-supersession.test.ts` (10 pass),
  `(cd plugins/sp && bun test tests/wrapup-drift-probe.test.ts)` (10 pass),
  `bun run test-pre-check` (50 rules passed), relative-link + frontmatter checks all clean.

# Working learnings

## 2026-10-08

### 1130 — Parse pi transcripts in session-timeline

#### Conventions

- The active-session timeline stays inside `plugins/sp`. It must not import `spur history` or `@gobing-ai/ts-llm-jsonl-importer`. The standalone plugin contract allows only `node:*` / `bun:*` and relative imports. Mirror importer field semantics by citation.
- Pi format is sniffed per file from the first known row (`type:"message"` plus `message.role` in user, assistant, or toolResult). Claude parsing stays an additive branch.
- A pi operator prompt is only a `role:"user"` message with text content. `toolResult` rows are results, never prompts.
- Tool calls come from assistant `content[]` items of `type:"toolCall"`, keyed by `id`. Results join on `toolCallId`. `ask_user_question` / `AskUserQuestion` call-to-result time is operator wait.
- Assistant `usage` maps `{input, output, cacheRead, cacheWrite}` onto the existing Tokens shape (`cacheWrite` → `cacheCreation`), counted once per row `id`.
- `compactions` is pi-only, counted from `type:"compaction"` rows, on both the segment and `totals`. Claude output omits the field.
- Edit the `.ts` sources and regenerate `session-timeline.mjs` and `run-summary.mjs` with `bun run build:scripts`. `run-summary` shares `lib/transcript.ts`, so its tests stay in the same check.
- Ended-session forensics stay on `spur history analyze --source pi --session <file-stem>`. `<file-stem>` is the transcript basename without `.jsonl`.

#### Errors fixed

- A pi transcript passed with `--transcript` used to return `{available:true, segments:[]}` because the parser only understood Claude `tool_use` / `tool_result` rows. A non-empty file that yields zero segments now returns `{available:false, reason:"unrecognized transcript format"}` with exit 0.
- With no `--transcript` and no `CLAUDE_CODE_SESSION_ID`, resolution now fails with a reason that names `--transcript` and the pi path `~/.pi/agent/sessions/<cwd-slug>/<file>.jsonl`.

#### Patterns

- Keep the segment model shared. Add a format branch in `promptText`, `accumulate`, and `parseRows` instead of a second timeline script.
- Put the pi forensic pointer in the session-review skill's imported-history sentence. The skill owns that route; the timeline does not grow a history client.

#### Gotchas

- Do not auto-pick the newest pi session file. Several pi sessions can share one cwd, and newest-wins selects the wrong transcript.
- A green Claude fixture suite does not prove the pi branch. The zero-segment guard and the absent `compactions` key on Claude output both need their own assertions.
- Regenerating only one `.mjs` twin leaves `run-summary` on the old parser.

### 1131 — Fix tool-call args digest collisions and attach pi tool durations

#### Conventions

- `args_digest` is sha256 of key-sorted stable JSON. String leaves get the same `DEFAULT_REDACTION_RULES` substring pass as `redactValue`. Do not collapse strings longer than 80 characters, and do not replace a whole value that matches `[A-Za-z0-9_-]{20,}`.
- Q4 loops group by `(source, session_id, tool_name, args_digest)` with count ≥ 3. Digest equality is the loop identity, so a lossy digest manufactures loops.
- Pi tool-call duration is importer-owned. Spur adopts a released `@gobing-ai/ts-llm-jsonl-importer` and re-imports. It does not fork mapper code into the app.
- `history analyze --session` is an exact `history_message.session_id` match. Pi stores the transcript file stem, not the bare uuid.
- A zero-match `--session` still writes the artifact, adds `warnings[]` code `session-not-found`, and the CLI exits 2. Other zero-data selectors stay exit 0.
- Native pi timing is `details.wallTimeMs`, else `message.durationMs`, else `details.toolMetadata.durationMs`. `started_at` / `completed_at` are written from `toolMetadata` only on that native branch. The timestamp-delta fallback and its guards stay as they were.

#### Errors fixed

- Distinct long bash commands and long paths shared one digest, so Q4 reported loops whose `args_raw` values differed. Secret-only differences that match a redaction rule still share a digest.
- Pi `toolResult` rows were skipped because duration attachment ran only for `source === 'omp'` and required normalized role `toolresult`. Pi normalizes `toolResult` to role `user`, so the match has to accept that role. Before the fix every pi `history_tool_call.duration_ms` was NULL and analyze warned `derived-unattributed-time`.
- `history analyze --session <bare-uuid>` returned an all-zero artifact with exit 0. It now exits 2 and, when a stored id contains the selector, suggests up to three ids (the full file stem).

#### Patterns

- Ship the importer change in ts-libs, publish, then bump the root catalog (`^0.5.19`) and refresh the lock. A catalog edit without a release does not change installed mapping.
- Old rows keep the old digest and null durations. Checkpoint incremental import will not revisit an unchanged file. Re-import with `--mode force-file` for one session, or a source-complete `--mode full`, after a `VACUUM INTO` backup.
- The loud-miss check is one warning code in the analyze action (`session-not-found` → exit 2). Do not turn every empty selector into exit 2.

#### Gotchas

- The suggestion query is `LIKE '%' || ? || '%'` with `LIMIT 3` and does not escape `%` or `_`. It is suggestion text only; the exact `COUNT` decides whether the warning fires.
- Digest redaction is the substring rule pass on string leaves. A short secret sitting under a key such as `api_key` is not rewritten before hashing. `args_raw` still has its own `redactRecord` seam.
- Re-import changes historical digests. Loop rows and any consumer that stored an old `args_digest` will not match until they are recomputed from the new rows.
- A bare uuid that happens to be a prefix of several stems can suggest the wrong stem. Pass the full file stem when the session is known.

## 2026-10-09 — Task 1134

- **Convention discovered:** `spur rule run` layers the *global* rules dir (`~/.config/spur/rules`) over the project's `.spur/rules`, so a rule installed by a concurrent session changes another tree's pre-check outcome mid-run. Confirm a surprising gate failure with `ruleCount` before attributing it to the diff, and check `~/.config/spur/rules` mtimes.
- **Error hit and resolved:** `SPUR_SKIP_GLOBAL_CONFIG=1` does NOT exclude the global rules layer, and `SPUR_GLOBAL_RULES_DIR=<empty>` silently disables the *bundled* preset layer as well (`includeBundled && !hasGlobalOverride`), breaking `rule run` in temp-cwd tests. A project-scoped rule gate therefore has to scope the rule steps only, not the whole `spur-check` chain.
- **Gotcha (confirmed on the second change):** `SPUR_GLOBAL_RULES_DIR=<empty>` must be exported for the RULE steps only — exported across the whole `spur-check` chain it makes `apps/cli/tests/output-envelope.test.ts` fail (its temp-cwd `rule run` relies on the bundled preset layer), 45 pass/0 fail without it.
- **Pattern that worked:** the ADR-130 plugin glue budget (250 lines/script) is enforced per file — a new driver call belongs in a NEW plugin script (`inline-run-dispatch.ts`) rather than in an already-full facade, and the manifest + `build:scripts` conversion list must both be updated or the installed twin is missing.
- **Pattern that worked:** the verify answer's requirement table must not be followed by AC rows whose cells contain the word `status`/`verdict` — the requirement parser re-opens on an id-like row (`(req: R…)` matches `includes('req')`) and swallows AC rows whose 4th cell normalizes as a status (`\bMET\b` inside prose). Phrase AC evidence to avoid those words.
- **Gotcha:** the pipeline's `confidence` check row is written as `warn` for anything below HIGH, and `aggregateVerifyVerdict` major-blocks an untagged `warn`, so a MEDIUM certification makes the stored artifact self-inconsistent and `done` needs `--force-done` (operator-approved).
- **Gotcha:** `superskill script convert` inlines `plugins/sp/lib/*` modules into the script bundle, so `import.meta.url`-relative paths inside a lib module would resolve from the *script* directory — keep entry resolvers local to each facade.
- **Gotcha:** a fresh worktree needs `bun install --frozen-lockfile --ignore-scripts`; a later plain `bun install` re-runs `prepare` (`lefthook install`) against the shared `.git`, and a stale `bun` registry cache needs `bun pm cache rm` before a just-published `0.5.20` resolves.
Verification added to the capture (`.spur/run/84499716-…-wrapup-learnings.md`, `## Verification of this artifact`):

- **Confidence level stated and bounded**: HIGH for the doc-repair step (anchored to recorded task sections or live `path:line`, both gates green this run: supersession pin 10/10,51/51 rules). Batch level recorded separately — 1137 HIGH, 1144 HIGH, 1147 MEDIUM (its own disclosed caveats), with an explicit note that the doc repair doesn't rest on 1147's MEDIUM evidence.
- **Uncertainty-phrase scan added and executed**: reproducible `rg` command, 14 hedge terms. Body scan → **0 matches**; the one pre-existing hit ("A guard action should always exit 0") was rewritten to "always exits 0" so the scan has no permanent known hit. The quoted hedge from my previous reply is recorded as the one open judgment call (ADR-135 entry vs ADR-022 amendment), not asserted as fact.
- Self-reference gotcha documented: the pattern text lives inside the verification section, so exclude that section when re-running.

No code, test or doc change — this is a reporting addition only; risk is that the scan is a text scan, so a hedge phrased outside the term list would pass unnoticed.

# Working learnings — batch 1137 / 1144 / 1147

## 2026-10-09

### 1137 — Feature status writes must not degrade to an unguarded mutation

**Conventions**
- One raw writer per domain fact. `PlanningWriteServiceImpl.transition` is the only place a task/feature
  `status` frontmatter field is written; everything else asks the service. A second writer is a defect,
  not a convenience (R3 pins this with a static scan of `packages/`, `apps/`, `plugins/`, `scripts/`).
- An injected port that decides validity is required, not optional. In a service whose purpose *is* the
  lifecycle mutation, `options.transitionPort !== undefined` branches are silent-bypass hazards: a
  caller that forgets the port gets the permissive path and a success it never earned.
- A missing dependency must fail loudly, never degrade. A missing `feature-lifecycle.yaml` is a
  `GuardDeniedError` naming the profile and the searched roots — never a fallback to the enum stub
  (`SchemaLifecyclePort`, `planning-write-service.ts:86`).
- Prefer a refusal that names the recovery over a fake success: `feature-reopen-unavailable` names both
  `spur feature check <id> --fix` and `spur feature update <id> active`.

**Errors fixed**
- `feature check --fix` used to mutate the file directly when no transition port was supplied
  (`feature-check.ts:281-286` pre-fix) — no lifecycle validation, no `## History` line, no event.
- The server's generic `feature.transition` handler reached the same permissive port, so over HTTP a
  client could push `active → verifying` without the `feature check --as` guard, or reach an undeclared
  edge like `backlog → done`.
- Review caught a parity hole in the first fix: the in-process guard ran the shell guard without
  `runDir`/`receiptRunPort`, so the D63 completion-receipt gate at `--as done` was skipped over HTTP —
  `strict` and the receipt port are now forwarded, and `runDir` is a *required* member of the deps
  interface so a future forgetter is a compile error, not a silent bypass.

**Patterns**
- Mirror an existing in-process gate rather than porting the spawning adapter: `transitionFeatureGuarded`
  follows `transitionTaskGuarded` (0966) — resolve the graph project-first, refuse undeclared edges,
  refuse `onEnter` targets with the CLI recovery message, run `kind: shell` guards as their owning
  service call, then commit through the service.
- Read guard severity off the YAML guard command (`--strict` in the command) rather than passing it
  unconditionally; unconditional `strict` over-denies warning-only edges.
- Put the guard in `packages/app` with a narrow deps interface plus a `resolveFile` test seam, so the
  bundled tier cannot hide a missing-graph case behind module state.
- One shared port factory (`createFeatureReceiptRunPort`) for both surfaces beats a second receipt
  mechanism.

**Gotchas**
- The premise can be wrong: the task was filed on "the HTTP reopen is unguarded". The reopen path was
  actually fine (`verifying → active` is an `always` edge, and history/events are emitted by the write
  service regardless of port). Refine re-pointed the work at the generic handler — re-verify the
  symptom before building the guard around it.
- Passing a *task*-profile lifecycle adapter to a feature write raises `FSMError: undeclared state`;
  the profile is per-domain.
- A false-fail check receipt (`1137-check-receipt.false-fail-sigterm.json`) with the same input digest
  as the certified PASS was an external SIGTERM, not a check failure. Digest alone does not distinguish
  the two — read the log.

## 2026-10-09

### 1144 — Bound the history import scope for single-session evidence

**Conventions**
- A timeout is not a scope limit. When a budget can be spent before any output, the command must report
  the size of the work it is about to do *before* starting it.
- Diagnostics go to stderr; `--json` gains a field, stdout stays pure JSON. Two `--json` CLI tests had to
  be re-pointed at stdout specifically — assert on the stream, not "the output".
- One construction site per message: `formatImportScopeLine` and `sourceTimeoutRemedy` /
  `sourceTimeoutDetail`, so the fan-out abort and the per-source warning carry the remedy exactly once.
- Additive beats breaking: `HistoryImportResult.scope` and `CoverageEntry.scope` are new optional
  fields; checkpoint resume, per-source isolation, budget semantics, exit code and the `source-timeout`
  warning code are unchanged.

**Errors fixed**
- A whole-corpus `--source pi --mode force-file` replay burned 601832 ms (10m03s, 4385 files) and produced
  no evidence; the proportionate `--file` import of the one session took 31.5 s. The abort text named
  only the budget and elapsed time, so the caller learned nothing until it was too late.

**Patterns**
- Reuse what discovery already resolved. `--file`, `--root` and `discovery.roots` are known before the
  importer runs, so the scope report is an O(stat) walk — no importer change.
- Estimate and label it: `≈` because the importer applies its own discovery filters. Exactness would
  require exporting the importer's filter.
- Missing paths count as 0, never fail the walk.
- Tell the caller the remedy in the failure text: `--file` for one session, `--root` to narrow,
  `--source-timeout none` for a deliberate full replay.

**Gotchas**
- `--dry-run` is not a scope preview — it parses the whole corpus (41.4 s measured) and answers a
  different question. Reaching for it wastes more than the thing it replaced.
- Never lower a per-source timeout to bound scope: legitimate full replays depend on it.
- Don't make the surface interactive (refuse/confirm on a large scope) — keep it a line plus a remedy.

## 2026-10-09

### 1147 — Wrapup write-scope guard and nested feature-transition verification

**Conventions**
- A free-form model step's scope cannot rest on prompt wording; a deterministic check after the step is
  the guard (ADR-096: deterministic fail-closed, no model judge).
- Run the cheap attribution check where the defect is introduced, so the failure names the step that
  caused it — and keep the expensive repo-wide tripwire as the untouched backstop.
- Report, never revert, a violating model's edits: a revert destroys the evidence and the operator
  decides.
- Snapshot *before* the step, compare after. Pre-existing dirt (a sibling task's uncommitted work) must
  never be attributed to the step under test.
- A guard action always exits 0 and writes a run-scoped status file that the state guard reads
  (0783 R4) — a non-zero shell exit cannot express "found a violation" without unwinding the run.

**Errors fixed**
- `doc-sync` re-added a deliberately delinked `docs/04_DESIGN.md` row and edited an unrelated test
  (`decision-log-query.test.ts`); `doc-tripwire` failed hours later at the repo-wide supersession pin,
  routing the run to `failed` and forcing hand reverts. Now `doc-sync-scope` names the offending path
  at doc-sync, and `doc-supersession` re-runs the pins right after.
- A lifecycle `onEnter` shell denial reported a bare `exit 1` — no stderr — so the root cause was
  unknowable. The denial now carries the last 2 KiB *by bytes* of the child's stderr, redacted through
  the run's configured secrets before the bound is taken.
- The nested `feature-verification` run failed under a wrapup while passing standalone. Root cause: a
  workflow-spawned `spur workflow run` inherits `SPUR_WORKFLOW_RUN_ACTIVE=1` and the CLI's recursion
  guard (0610 R4) refuses it. The shared invocation path now clears the marker for that one bounded,
  definition-pinned child; the guard stays binding everywhere else.

**Patterns**
- Fix the shared invocation path, never a wrapup-only special case. The pass was never wrong; its
  invocation was refused.
- Instrument first (stderr tail), then reason. The candidate causes (inherited `__runId`, DB lock, cwd
  difference) collapsed to one once the child could speak.
- Byte-bound + redact any captured subprocess output; a character slice is not a byte bound.
- A pipeline change that touches `plugins/sp` needs `build:bundle` **and** `build:scripts` in the same
  change — the bundle invalidates the `.mjs` twins (the stale-twin trap), verified by
  `scripts/commands/script-contract-check.ts`.

**Gotchas**
- The wrapup step's own write scope is narrow: `docs/**` except `docs/tasks*` / `docs/features*`, plus the
  declared learnings capture. A corpus write fails the step with a scope violation, and a row absent
  from `docs/04_DESIGN.md` for a superseded satellite is intentional — never re-add it.
- `bun workflow validate` on the new locator wrappers exits 0 with warn-level composition findings
  (6 logical commands vs a warn threshold of 5), the same warn class the existing `metrics-record` /
  `feature-transition` wrappers carry. Not an error; do not "fix" it by weakening the threshold.
- The scope check reads a git-owned listing, so a write landing in a globally gitignored path is
  invisible to it. Disclosed, not silently accepted.
- Closing honestly can be blocked by policy, not content: a MEDIUM-confidence verdict cannot pass a
  `task-pipeline` confidence row that writes `status=warn` for anything below HIGH when
  `done-transition-guard` maps `warn → PARTIAL`, even though both completion guards accept anything
  above LOW. 1147 closed `done_forced` with that stated; the inconsistency is filed as task 1154.

## 2026-10-10 (wrapup / doc-evolve pass over this batch)

**Conventions**
- Satellite first, index only when the pointer changes. This batch's T3 edits landed in five
  `docs/design/*` satellites; `04_DESIGN.md` pointers were unchanged, so the index needed no edit.
- A wrapup's doc step repairs projections, it does not add delivery receipts: this pass added one
  mechanism invariant to `03 §12.2` (lifecycle validity is proved, never assumed), one sentence each to
  `03 §6.2` (nested-run marker) and `03 §7` (pre-start import scope), and ADR-135 for the cross-transport
  trust rule — no per-task paragraphs.
- A mechanism that binds every future transport is an ADR candidate; a mechanism that binds one service
  is not. The in-process guard binds any transport and any in-process caller, so it got an ADR; the
  history scope line did not.
- Verify docs claims against source, not memory: every clause in the new 03/00 text was grepped to a
  `path:line` (port default, guard wiring, refusal text, env-marker name) before writing.

**Gotchas**
- After editing `00_ADR.md` or an index row, re-run `bun test repo-wide-tests/adr-supersession.test.ts`
  — the wrapup now executes that pin immediately after doc-sync, and its g2 pin fails the step if a
  delinked row reappears.

## Verification of this artifact

**Confidence: HIGH** for the doc-repair step. Every mechanism claim above is anchored either to a
recorded task section (`Solution` / `Testing` / `Review`) or to a live `path:line` in this tree, and
both gates that guard this step passed in this run: `bun test repo-wide-tests/adr-supersession.test.ts`
→ 10 pass / 0 fail, `bun run test-pre-check` → all 51 rules pass. The changed-path set is confined to
`docs/00_ADR.md`, `docs/03_ARCHITECTURE.md` and this capture, which is inside the declared doc-sync
write scope.

*Batch-level confidence is mixed and recorded as such:* 1137 and 1144 closed at HIGH; 1147 closed at
MEDIUM (its AC4 equivalence was observed at the child-env mechanism with a stub child, and its
R1/R2 tests have no recorded fail-without-fix transcript). Nothing in the doc repair above depends on
1147's MEDIUM evidence — the two assertions used here are the shipped YAML command
(`feature-lifecycle.yaml:60`) and the marker name (`workflow.ts:88`), both directly observable.

**Uncertainty-phrase scan** (hedges are what make a wrapup unverifiable, so they are checked rather
than trusted):

~~~bash
rg -in 'should|probably|likely|seems|appears to|might|maybe|I think|presumably|arguably|somewhat|unverified|not sure' \
  .spur/run/84499716-b819-406d-b359-90264b16794f-wrapup-learnings.md
~~~

- Result: **0 hedging matches.** The pre-scan found one — "A guard action should always exit 0" — and
  that line was rewritten to "always exits 0" so the scan carries no permanent known hit.
- The pattern text itself appears once in this section; exclude this section when re-running, otherwise
  the scan reports its own pattern.
- The wrapup reply accompanying this capture carried one hedge ("it should collapse into an ADR-022
  amendment instead") about whether ADR-135 is a new entry or an ADR-022 amendment. That remains an
  open judgment call for the operator and is not asserted as fact anywhere above.
## 2026-10-10

### Task 1151 — segment pi skill invocations as operator prompts

- **A "wrapper" prefix is not evidence of an injected body.** `session-timeline` dropped every pi user
  row opening `<skill name="` as an injected body, which silently discarded the prompts that start each
  batch. When a classification rule has no true positive in a 2,452-row census, delete the class rather
  than keeping it as an always-zero field.
- **Regenerate every twin that bundles the changed module.** `plugins/sp/scripts/inline-run-setup.mjs`
  inlines `lib/transcript.ts`, so deleting a helper from the lib left a copy of it under
  `plugins/sp/scripts` and failed the "no longer exists" acceptance criterion until that twin was
  converted too. Grep the whole target directory, not just the modules named in the plan.
- **Line budgets survive formatting, not line merging.** Biome re-splits multiple statements written on
  one source line, so a compaction that only joins statements buys nothing after `bun run format`.
  Reduce statements, comments or structure instead.

### Task 1153 — exempt `@home-node` from the DD-09 sweep

- **A short-circuit that reads as "no data" is a latent trap.** `checkAcCoverage(…, 'task-local')`
  returned `orphans: []` without computing it, and its own comment warned that the feature-side sweep
  would misread it. Fix the computed value even when no caller reads it yet; the field is consumed the
  day a second caller appears.
- **Freeze a marker as a scenario-level tag read through the real parser** rather than matching wording.
  Wording heuristics silently exempt a capability scenario that happens to be phrased like a structural
  one.
- **A structural repair can displace a neighbouring doc comment.** Adding a `const` doc block directly
  above an already-documented exported interface orphaned that interface's TSDoc and failed
  `every-export-has-tsdoc` at the gate — but not the test suite. Place new declarations above the
  existing doc block, not between it and its declaration.

### Task 1155 — reject physical overlap before `bundle-config` cleanup

- **A lexical containment check is the wrong question for a destructive step.** `relative(resolve(t), SOURCE)`
  answered "is the path textually inside the source?", so a symlinked parent aliased the repo, the guard
  passed, and `rm` deleted the real `config/` before `cp` failed. Canonicalize both sides with `realpath`
  and refuse overlap in both directions before any removal.
- **Copy the implementation byte-for-byte and import the copy by absolute file URL** to test a destructive
  path safely: the copied module's `import.meta.url` binds its own `SOURCE`, so the destructive cases run
  against a disposable fixture instead of the live checkout.
- **A fixture copy is still a measured source file.** Bun's coverage instrumentation picked up the temp
  copy of the script from `$TMPDIR` and failed `coverage-gate`; placing the fixture repo under a
  `tests/…/fixtures/…` path matched `coveragePathIgnorePatterns` and excluded it.

### Task 1160 — parse raw numstat paths with `-z`

- **Read Git's machine format, not its rendered one.** Under the default `core.quotepath`, a non-ASCII
  hook path arrived as a C-quoted string that matched no sensitive pattern, so a safety classifier routed
  it to the fast lane. `--numstat -z` yields raw NUL-terminated records and explicit rename pairs.
- **Split a `-z` count header at its first two tabs only.** A raw path may itself contain tabs, newlines
  or a literal ` => `, and an empty path field is the rename form that consumes the next two records.
- **Binary rows and `-` counts must not be confused with malformed framing**: validate the frame
  (termination, counts, rename halves) and fail safe, so a dropped row cannot silently bypass the lane.
- `globToRegex` needs `dotAll`: without it a `**/*.sql` glob cannot match a `.sql` file beneath a
  directory whose name contains a newline.

### Task 1161 — revalidate the PR head during review wait polling

- **A snapshot taken once is not an invariant.** `wait` captured `headRefOid` at start and filtered every
  poll against it, so it could only ever answer about the commit it began on. Re-read and re-assert at
  the top of every poll *and* immediately before each terminal emission.
- **Pin the identity, not just the revision.** Pinning the PR **number** as well as the head means a
  different PR appearing on the branch is a failure rather than a silent retarget.
- **A final recheck narrows a race; it cannot close it.** Say so in the design and keep the downstream
  guard (`collect`) as the second line of defence instead of claiming TOCTOU safety.

### Task 1164 — allow inbox offsets beyond the page-size ceiling

- **A page position is not a page size.** Routing `offset` through the limit parser applied the 500 cap
  to a position, so every deep page repeated page 500. Give a different meaning its own parser.
- **Prefer a strict decimal parser over `parseInt`.** `parseInt('12abc')` is 12 and `parseInt('+5')` is 5;
  requiring the whole trimmed value to match `^[0-9]+$` and pass `Number.isSafeInteger` closes both
  holes and documents the contract.

### Task 1165 — pin the landing-record and reconcile failure diagnostics

- **A non-fatal diagnostic is only pinned by a fault injected at that branch's own dependency.** A
  SQLite `BEFORE UPDATE … RAISE(ABORT, …)` trigger rejects exactly the reconcile UPDATE; a regular file
  at the durable records directory makes the recursive `mkdirSync` fail deterministically; a scoped
  second-target-open spy exercises the outer catch.
- **A namespace-level `spyOn(domain, 'createMigratedDb')` passthrough works on Bun 1.3.14** and is
  self-verifying when the test asserts the injected failure actually reached the catch — a silent
  non-interception fails the test rather than passing it vacuously.
- **Citing a run-scoped path that lives only inside a temp fixture blocks `record`.** The verdict answer
  named `.spur/run/persist-out.json`, which resolves in neither `.spur/run/` nor
  `.spur/memory/{evidence,runs}/` here; describe fixture-local artifacts in prose instead of anchoring
  them, or the record step refuses with "unresolved run citation".

Verification added: 11 claims re-checked against primary sources in this tree, each with `path:line`, method, and confidence.

- **HIGH (9):** `getSessionId()` verified against the **repo-pinned 0.87.1** types (`session-manager.d.ts:246`, `:178`) — also present in the global 1.1.0, so not version-fragile; `import.meta.main` verified by direct probe on the pinned Bun 1.3.14 (`false` when imported, `true` as entry) rather than by assertion; thresholds at `bunfig.toml:15`; the entrypoint-lines-uncovered fact cited to `inline-1159-a10fd920-review-answer.txt:34`; `GLUE_BUDGET_LINES` at `script-contract-check.ts:489,586`; minute-granular ids at `context-session-start.ts:144`; `CLAUDE_CODE_SESSION_ID` fallback at `context-owner.ts:33-41` +4 test pins; adapter copy ignored at `.gitignore:84`; `SECRET_PATTERN` miss at `agent-execution.ts:7`; routing at `hooks.json:22,33`.
- **MEDIUM (2 sub-claims + 1):** Superskill-as-generator (inferred from path); `SECRET_PATTERN` being off the ledger path (inferred, not reproduced); superskill's ownerless pointer (cross-repo). Split out rather than folded into HIGH.
- **Not verified:** the `import.meta.main` *type declaration* — `@types/bun/index.d.ts` only re-references `bun-types`, which is not installed in this worktree, so only runtime behavior is evidence-backed.
- **Correction found while verifying:** an earlier glob missed the types; the authoritative file is the repo-local pinned 0.87.1, and `bun-types` absence means I no longer cite the task record's version claim on trust.

Scope unchanged: only the two `docs/` files modified; learnings artifact updated in place (140 lines, 11 verification rows).

# Working learnings — tasks 1158, 1159 (feature H21)

## 2026-10-10 — 1158: Redact quoted JSON credentials before persisting tool summaries

**Root cause pattern (reuse this).** A bare `key=value` secret redactor silently misses the same secret once the key is quoted. `scrubSecrets` matched only when the separator sat immediately after the bare key, so `{"password":"…"}` reached `.spur/context/token-ledger.jsonl` as plaintext. Any secret scanner must be tested against the *real* spelling a tool command produces, not the canonical form — for Bash that means `"key"`, `'key'`, shell-escaped `\"key\"` inside a double-quoted argument (`curl -d "{\"password\":…}"`), and an unquoted scalar (`{"token": 12345}`).

**Ordering is the guarantee.** The quoted pass runs first, on the full summary text, before the Bearer / `key=value` / Authorization passes and before the 200-char summary cap and 4 KiB input cap. Truncating before scrubbing would leave partial values; capping after scrubbing cannot re-expose what was removed. A redactor is only a pre-storage boundary if it runs pre-cap.

**Escape-aware scanning, fail closed.** Inside a value, `\"` and `\\` are content, never terminators. When the terminator is ambiguous (shell-escaped opener), the regex consumes a JSON-level escaped quote as content, stops only at a clean `\"`, and otherwise redacts through end-of-input. Round-2 reviewer repro: treating an inner `\"` as the terminator leaked the suffix of a quote-bearing and of an unterminated value. Unterminated values, including a trailing lone backslash, redact to end of input so a truncated command cannot leak.

**Negative pins carry as much weight as positive ones.** `token_count`, `tokens`, `tokenizer`, `authorization_header`, a benign quoted command, and a filename that merely *contains* a sensitive word (`{"file":"my_secret_sauce_recipe.md"}`) must stay byte-identical. An over-matching redactor makes the ledger unreadable, which is its own data loss.

**One pass in the shared core, zero adapter churn.** Extending `scrubSecrets` fixed every caller — `truncateSummary`, `redactText`, `cappedByteLength`, and the Pi extension's `tool_result` recorder, which imports `recordToolUseEvent` — with no new helper, dependency, or public surface. Fix security behaviour at the shared seam, not per adapter.

**Assert persisted bytes, not just the return value.** A regression that inspects only the returned event misses the actual leak vector. Pin `recordToolUseEvent` against a temp `.session.json` and assert markers are absent from the raw `token-ledger.jsonl` bytes, plus a spawned real-hook pin. Use synthetic markers only; never persist real credentials, never rewrite historical ledgers.

**Gotchas.**
- Token estimates legitimately change when redaction removes previously-leaked bytes. Do not pin the old numeric estimate; the cascade now sees the scrubbed length.
- The gitignored installed adapter copy (`apps/cli/plugins/sp/hooks/context-post-tool.ts`) still carries the pre-fix code. It is Superskill-generated — regenerate via install, never hand-edit.
- The same bug class exists on an adjacent pre-existing redactor (`SECRET_PATTERN` in `packages/app/src/observability/agent-execution.ts`, V9). File it as a follow-up rather than widening scope.

## 2026-10-10 — 1159: Preserve parent ledger ownership when nested sessions end

**Owner identity must be host-native.** Only the host's own native session id separates owner from child. The ledger id is shared by every nested run, `process.pid` is a fresh process per hook event, and `SPUR_RUN_ID` is present on nested children — none may gate teardown. Claude uses payload `session_id`, falling back to `CLAUDE_CODE_SESSION_ID` only when the payload id is absent or empty; Pi uses `ctx.sessionManager.getSessionId()` (V1).

**Reuse must never transfer ownership.** A nested start returns the reused ledger id and writes nothing. Ownership is frozen at pointer creation, so a child inheriting the pointer cannot later close it, while a genuine owner that itself carries `SPUR_RUN_ID` still can.

**Exactly-once shutdown needs two independent guards.** (1) Look for an existing `session_end` row before appending, so a replay after a failed pointer cleanup never writes a second rollup. (2) Re-read the pointer before deletion and require both the ledger id and the owner to be unchanged, so a pointer replaced mid-record is left untouched. Removal is best-effort; the end row is the idempotence anchor.

**Fail closed on legacy state.** Ownerless pre-existing pointers stay readable and reusable for tool recording but cannot be finalized or removed — never delete or finalize a pointer you cannot attribute. Existing idle-start expiry retires them; there is no fabricated migration.

**Gotchas.**
- Owner-gating invalidates fixtures: any test seeding an ownerless happy-path pointer must be updated to seed an explicit owner, or it fails for the wrong reason.
- Never use the test-runner PID as an identity in tests.
- Bun leaves the bodies of `if (import.meta.main)` entrypoints uncovered when the module is imported by a test (V2: the runtime probe, plus the recorded per-file coverage showing exactly the entrypoint lines uncovered). Against the 90/90 per-measured-file threshold (V3) that forces the logic into a pure, import-free module (`context-owner.ts`) — which is also the half a unit test can reach. Write hook entrypoints as `stdin read → pure helper → exit(0)` and keep the logic below.
- `context-session-start.ts` had to stay under `GLUE_BUDGET_LINES` (250, enforced by `scripts/commands/script-contract-check.ts`). The fix was a compaction — re-export `SessionOwner` from the start module, keep stop's import type-only — with no exported symbol, behaviour, or assertion dropped.
- Accepted limits to restate rather than hide: the `CLAUDE_CODE_SESSION_ID` fallback can be inherited by a child, so a payload without `session_id` may derive the parent owner; minute-granular ledger ids (`session-YYYY-MM-DD-HHMM`) let a same-minute session suppress its own `session_end`; the idle-reuse heuristic lets independent concurrent sessions strand each other.
- Plugin source and deployed wiring are different surfaces. `hooks.json` routes SessionStart/SessionEnd to `superskill hook run sp context-session-*`, whose in-CLI runners keep their own pointer with no owner field, so on the installed Claude path this fix is not the runtime; the Pi extension path (`plugin.json`) does exercise it. Say so in the verdict — a green plugin suite does not prove the deployed host path.

## Cross-cutting — doc-sync and wrap discipline (both tasks)

**The drift probe is a candidate list, not a work list.** It flagged every changed path under a doc-owned glob, including `plugins/sp/hooks/**` test files and the tool-owned task corpus. Only `docs/design/observability-contracts.md` and the derived `03` topology actually needed repair. Confirm each candidate against source before editing.

**A satellite edited during a task must update its own metadata.** 1159 added the ownership paragraph but left `updated_at: 2026-10-04` and omitted `1159` from `related:`. A satellite's frontmatter is its machine-readable contract; a content change without it is itself drift.

**Verify the authority before "repairing" it.** Both tasks sit inside ADR-129's existing boundary (one ledger/session core, hosts are normalizing adapters); neither introduces a new cross-module boundary, and a bugfix restoring an existing contract needs no ADR (§6.1). `docs/00_ADR.md` was checked and correctly left unchanged — touching an ADR to look responsive is worse than no edit. Likewise `docs/04_DESIGN.md`: no satellite was added, moved, or renamed, so the index pointers are unchanged and need no ceremonial edit, and a row intentionally absent for a superseded satellite must not be re-added.

**Derive evidence for prose from code comments and tests, not from the task's own summary.** Every claim added to `observability-contracts.md` §7.8b was checked against `context-post-tool.ts` (pass ordering, escape handling, key-must-end-on-a-sensitive-word), `guard-extension.ts` (shared recorder import), and the negative-pin matrix in `token-estimate.test.ts`.

## Verification — source citations and confidence

Method: every API, library and environment claim was re-checked against a primary source in this
tree during the wrap (installed pinned types, pinned runtime, source files, recorded pipeline
artifacts) rather than carried over from the task record. Confidence reflects the strongest evidence
actually obtained, not the plausibility of the claim.

| # | Claim | Source citation | Method | Confidence |
| --- | --- | --- | --- | --- |
| V1 | Pi exposes `ctx.sessionManager.getSessionId(): string` on the context session manager; `ReadonlySessionManager` includes `getSessionId` | `node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts:246` (signature) and `:178` (the `Pick<…>` type) — repo-pinned `0.87.1` (`package.json` devDependencies) | grep of the installed pinned `.d.ts`; same signature also present in the globally installed `1.1.0`, so the usage is not version-fragile | HIGH |
| V2 | `import.meta.main` is `true` only for the process entry, so an imported module's entrypoint block never executes under test | Runtime probe on the pinned Bun `1.3.14` (`bun --version`, `packageManager: bun@1.3.14`): a module printing `import.meta.main` reports `false` when imported and `true` when run as entry | direct execution, repeatable with a two-file probe | HIGH |
| V3 | Coverage is gated per measured file at 90 % lines / 90 % functions | `bunfig.toml:15` `coverageThreshold = { lines = 0.9, functions = 0.9 }` | source read | HIGH |
| V4 | The uncovered lines in the touched hooks are exactly the `import.meta.main` bodies | `.spur/run/inline-1159-a10fd920-review-answer.txt:34` (per-file coverage: `context-owner.ts` 100/100, `context-session-start.ts` 100 funcs / 95.65 lines, `context-session-stop.ts` 100 / 96.04; uncovered = start `215-217`, stop `199-201`) | recorded pipeline artifact | HIGH |
| V5 | Plugin glue files are budgeted at 250 lines | `scripts/commands/script-contract-check.ts:489` (`GLUE_BUDGET_LINES = 250`), enforced at `:586` | source read | HIGH |
| V6 | Ledger ids are minute-granular (`session-YYYY-MM-DD-HHMM`), so a same-minute session can suppress its own `session_end` | `plugins/sp/hooks/context-session-start.ts:144` | source read | HIGH |
| V7 | `CLAUDE_CODE_SESSION_ID` is used only as a fallback when the Claude payload omits `session_id` | `plugins/sp/hooks/context-owner.ts:33-41`; pinned by tests at `plugins/sp/hooks/context-hooks.test.ts:1062,1075,1141,1177` | source read + existing green tests | HIGH (repo behavior) |
| V8 | The installed hook adapter copy under `apps/cli/plugins/` is generated and must not be hand-edited | `.gitignore:84` ignores `/apps/cli/plugins` | `git check-ignore` | HIGH that it is generated/ignored; **MEDIUM** that Superskill specifically is its generator (inferred from the path, not asserted by a tracked script) |
| V9 | The adjacent `SECRET_PATTERN` redactor misses the same quoted-key class | `packages/app/src/observability/agent-execution.ts:7` matches only `[:=]` after a bare key; `:339` applies it | source read | HIGH that the pattern misses quoted keys; **MEDIUM** that it is off the token-ledger path (inferred from the write path, not reproduced) |
| V10 | The installed Claude path dispatches these hooks through `superskill hook run`, so the plugin source is not the deployed runner | `plugins/sp/hooks/hooks.json:22,33` (and the stop entry) | source read | HIGH for the routing; **MEDIUM** for superskill's internal ownerless pointer (cross-repo, not verifiable in this tree) |
| V11 | Claude's hook payload `session_id` is the host's stable session identity | Verified only behaviorally, through this repo's adapter and its tests (V7) | no vendor spec is vendored in-tree | MEDIUM |

**Not verified.** The *type declaration* for `import.meta.main` could not be confirmed in this worktree:
`node_modules/@types/bun/index.d.ts` is a single `/// <reference types="bun-types" />` line and
`bun-types` is not installed here, so only the runtime behavior (V2) is evidence-backed. No ADR, index
row or corpus claim was altered on the strength of an unverified claim.
**Doc-evolve wrapup (constitution 99): drift audit on batch 1156/1157**

| Check | Command | Result |
| --- | --- | --- |
| T3/T9 sync for `apps/cli/src/commands/projects.ts` | diff of merged satellite vs `project-stop.ts:172-217`, `projects.ts:409-459`, `project-registry.ts:611-617` | Already synced in `ae5be18e1` (same merge): §3.1 item 4, §3.2 step 2, §6 `stop` row match code |
| ADR necessity (99 §6.1) | `rg` ADR-037 + lock/termination terms in `00_ADR.md` | No amendment needed — bug fix strengthening an existing invariant, no new boundary |
| `03_ARCHITECTURE.md` mechanism claims | `rg ProjectRegistry/stale/SIGTERM` | Only accurate mentions (`:168`, `:780`); no stale mechanism |
| `04_DESIGN.md` index | pointer scan + broken-link scan of every `design/*.md` link | Clean, 0 broken; `project-switcher` row present; **`spur-team-mode-design.md` has no row and stays that way** (superseded) |
| Metadata contract (§4.3/§7.1) | frontmatter `updated_at` vs `git log -1` per file | 1 defect: `docs/design/project-switcher.md` said `2026-10-05`, content edited 2026-10-10 |

Repair: `docs/design/project-switcher.md:5` `updated_at: 2026-10-05` → `2026-10-10`. Nothing else touched; no corpus writes (`git diff --stat` = 1 file, 1 line). `bun run link-check` passes. Learnings written to `.spur/run/75333f1d-0d95-45ce-8c50-4f23898134f2-wrapup-learnings.md`.

# Batch learnings — 2026-10-10

## 1156 — Require project ownership before registry and CLI cleanup signal a listener

**Errors fixed**
- `ProjectRegistry.refreshProjects` SIGTERM'd whatever PID held a deleted project's port, and CLI
  `spur projects stop` independently signaled raw `fuser` output — two unguarded port→PID paths.
- Termination was reported as success even when `sendSignalToPid` returned false or a replacement
  listener had already taken the port.

**Patterns**
- One shared owner seam beats two parallel fixes: `stopRegisteredProject(entry, options)` in
  `packages/app/src/services/project-stop.ts` now backs both `refreshProjects` and the CLI verb;
  each caller maps refusal onto its existing error channel, so no new DTO, verb or flag appeared.
- Ownership proof must come from two independent facts over one loopback host: `/api/health`
  `service === 'spur'` **and** `/api/project` path exact match, plus PID rediscovery unchanged
  immediately before every signal. Re-probe fully before escalating to SIGKILL; a changed PID is a
  replacement and is never signaled.
- Report `terminated` only after the original listener is observed gone; an absent listener is an
  idempotent success that still clears the port, a foreign listener is a refusal (exit 1, port
  preserved, never printing `Stopped`).
- Module cycle avoidance: `project-registry` loads `project-stop` via one cached dynamic import
  because the helper reuses that module's process helpers.

**Gotchas**
- `isPortLive` / `probePort` are TCP liveness, not identity. A health probe alone, a process name,
  or the deleted directory's owner marker proves nothing — the deleted path may be gone precisely
  when the orphan needs cleanup.
- CLI tests cannot thread options through `main()`; a process-wide fetch seam
  (`setProjectStopFetchForTests`, matching the existing `setPortProbeForTests` pattern) is the
  established way to make that path testable.
- Residual, deliberately unfrozen: PID reuse between the last check and the signal (no pidfd
  redesign), and `refreshProjects` holding the advisory lock across up to 4×1s probes + 2×2s kill
  waits per stale entry — filed as task 1167 rather than restructuring inside 1156.

## 1157 — Keep live registry lock owners exclusive past the retry timeout

**Errors fixed**
- `withLock` deleted the lock directory after a 2.5s retry timeout, admitting a second writer while
  the first was alive; the original owner's `finally` then recursively deleted the replacement lock.

**Patterns**
- Fail closed instead of guessing staleness: no age-based reclamation, no stale reaper. Timeout means
  "refuse with the existing `Failed to acquire lock` error", which is a documented operational limit
  (marked in code as `shortcut:`) rather than an open design option.
- Ownership = a unique marker written with `flag: 'wx'` inside the mkdir lock. Release unlinks only
  its own marker and then attempts non-recursive `rmdirSync`; a missing own marker forbids directory
  removal, so a replacement claim survives.
- Retry only `EEXIST`; `EPERM`/`EACCES` and every other errno fail fast instead of burning the 50×50ms
  budget (measured 2026-08-18: that backoff was the entire cost of 5s-timeout test failures).
- The same "unique marker + own-marker unlink before rmdir" pattern already exists in
  `project-server-owner.ts` — reuse the house pattern instead of inventing a second one.

**Gotchas**
- Bare `rmSync`/recursive removal on lock paths is the failure mode; `rmdirSync` + marker discipline
  makes the unsafe operation unrepresentable.
- Lock tests need deterministic scheduling: an explicit deferred release promise, not real sleeps;
  only one bounded real-time contention test is worth its cost.

## Wrap-up (doc-evolve, same batch)

- Both tasks' contract changes already landed in the owning satellite
  (`docs/design/project-switcher.md` §3.1 concurrency, §3.2 refresh, §6 CLI table) in the same merge,
  so `00_ADR`/`03_ARCHITECTURE`/`04_DESIGN` needed no change — a bug fix that strengthens an existing
  invariant is not ADR material (99 §6.1), and an unchanged index pointer needs no ceremonial edit.
- Repaired one real drift: that satellite's `updated_at` stayed at 2026-10-05 while its content was
  edited on 2026-10-10 (99 §4.3/§7.1 metadata contract).
- The one satellite with no `04_DESIGN.md` row (`spur-team-mode-design.md`, superseded) stays unlinked
  on purpose — do not re-add it.

Skipped: no repository-wide doc audit (§7.1 says routine wrap-up needs affected owners only), and I did not re-verify `docs/help*` prose — the `stop` help summaries ("Stop a project's server") stay true under the narrowed behavior, so I judged them non-drift rather than rewriting them. Risk: if you want `docs/help2/projects.md` to spell out the new refusal semantics, that's a follow-up edit nobody has asked for.

## 1171/1172 follow-up — the `laya-local` block was lifecycle, not a timeout (2026-10-12)

- **The recorded diagnosis was wrong.** Tasks 1169/1171/1172 and the design satellite §6 blamed a
  missing driver budget. `ts-laya-mlx` already bounds the call (`startupTimeoutMs` 120 s,
  `requestTimeoutMs` 30 s) and the answer came back in ~1.5 s. The process then hung for ~1 h.
- **Actual root cause:** `createLayaDriver` keeps a `LayaWorkerClient` warm "for the client's
  lifetime", exposes no disposal (the returned object is `{ name, ask }`), and `DecisionMaker`/
  `DecisionMakerRegistry` have no dispose either — so a Python worker's piped stdio kept the event
  loop alive after the command printed its result. Reproduce with
  `spur decision run maker-liveness --maker laya-local` and watch the wall clock, not the output:
  `timeout 60 …` kills it (exit 124) even though the JSON is already on stdout. Killing the
  `laya_worker.py` child makes the parent exit instantly.
- **Diagnostic method that found it:** compare `date +%s` around the command (output present, wall
  time == the timeout) and `ps -Ao pid,ppid,command | grep laya_worker` — a "hang" whose result is
  printed is a lifecycle leak, not a slow call. `time | head -c` hides this: it exits when the pipe
  closes, not when the process does.
- **Fix:** Spur owns the client. `DecisionService` builds it through the registry's typed
  `driverOptions['laya-local'].client` seam (lazily, so the Apple-Silicon check stays at first ask
  and `list`/`status` still work on a host that cannot serve the backend) and releases it in
  `dispose()`; `disposeDecisionServices()` runs once at the CLI process boundary (`runCli`). A
  disposed service stays usable — the client is rebuilt on the next ask.
- **Makers are not interchangeable with `dispose`:** `fm-local` spawns one-shot processes per ask and
  `typesafe`/`clef` are HTTP, so only `laya-local` needs this.
- **Second, unrelated defect found while verifying (fixed upstream in `ts-libs`, unreleased):** the hub
  sends `state: null` when every declared parameter is absent (`buildState` returns null when only
  `instructions` exists), the SDK drops the null field, and the TypeSafe API rejects it with
  `422 state: Field required`, which the hub maps to `reason: 'error'`. Every *parameterless* catalog
  decision (`maker-liveness`, `needs-design`, `idea-recommendation`) therefore falls back on the
  shipped default maker `typesafe` — measured with `state: null` → 422 and `state: ''` → answered.
  `ts-libs` now applies the null→`''` mapping the laya and fm drivers already used
  (`typesafe-driver`), together with the `DecisionDriver.dispose()` / `DecisionMaker.dispose()` /
  `DecisionMakerRegistry.dispose(name?)` seam; this repository sees both after the `^0.5.23` bump.
  It did not affect HITL gates: those always pass a non-null state (`{actions,node}` / the evidence
  payload / `gate-evidence`'s prompt+evidence+node).
- **Test hermeticity gotcha:** `apps/cli/tests/workflow/idea-pipeline-rescue.test.ts` builds an
  "explicit PATH, no ambient spread" env but omitted `HOME`, so the child's `os.homedir()` fell back
  to the passwd entry, read the machine's `~/.config/spur/config.yaml`, and let its
  `decisions.maker: fm-local` decide an asserted maker resolution — the fallback E2E only passed on a
  machine whose global maker cannot answer. Pin `HOME` in any hermetic config-layering test.
Wrap done. Scope respected: one file changed, inside `docs/` only.

**Drift repair (task 1185, T3 sync):**
- `docs/design/workflow-execution-economy.md` — the owning satellite for the feature-verification receipt contract and the inline-run bundle surface:
  - Added the "Stale-consumer diagnosis (task 1185, A33)" paragraph to the receipt contract: what the widened denial names (override path, consumer script, missing export(s), entry path), the two workable remedies, the retired reinstall advice, the fail-open classification bound (`<workdir>/.spur/`), and unchanged fail-closed semantics.
  - §2.4: one sentence noting the reciprocal consumer-side check beside the 1120 stale-bundle `resolveAppEntry` guard.
  - Frontmatter: `updated_at` 2026-09-28 → 2026-10-12, `related` += `"1185"` (§4.3).
- Verified claims against source: `lifecycle-adapter.ts:366/372/389`, `actions/shell.ts:191`, `consumer-compat.ts` present, `runFeatureVerification` exported in `inline-run.generated.d.mts:26`.
- **No edits to `00`/`03`/`04_DESIGN.md`/`AGENTS.md`:** ADR-135 and `03 §12.2` assertions still hold (denial widened, not replaced; fail-closed unchanged); the satellite title and `04` index pointer are unchanged, so no ceremonial index edit (§4.5). The absent superseded-satellite row was left absent.
- No task/feature corpus writes; `git status` shows only `M docs/design/workflow-execution-economy.md`.
- Learnings artifact written to `.spur/run/54fbdf17-3511-4df2-8a41-8f2f6654791a-wrapup-learnings.md`.

# Wrap-up learnings — run 54fbdf17

## 2026-10-12 → 2026-10-13

### Task 1185 (A33) — Name the consumer that requires a retired inline-run bundle export

**Patterns / conventions**

- A contract retirement needs guards in both directions. Task 1120 shipped the stale-*bundle* guard
  (`plugins/sp/lib/inline-run-app.ts` `resolveAppEntry`/`loadInlineApp`); 1185 added the reciprocal
  stale-*consumer* check — same error shape (consumer path, missing export(s), entry path, both
  workable remedies), one layer out.
- Guidance must only offer remedies that can work. The consumer's own message advised
  "reinstall/upgrade @gobing-ai/spur" when the installed bundle was already current — advice that
  cannot succeed is worse than none. The two real remedies: remove the project-layer override so the
  bundled definition applies, or migrate the consumer to the app-owned operation
  (`runFeatureVerification`).
- Diagnosable stderr dies inside nested workflow runs: `spur workflow run` reports
  `transitionsTaken: 0` plus a bare `exited with N`. Fix at the failure boundary — classify the
  child's output and *append* the named diagnosis to the outer denial (`State "<to>" onEnter shell
  failed (exit N)` kept verbatim), never replace it. Fail-closed semantics and golden messages stay
  intact.
- Classification must fail open: recognition bounded to `<workdir>/.spur/` consumers and the exact
  compat-complaint shape, so every other failure keeps its previous message and a genuine
  verification FAIL fabricates no consumer diagnosis.
- Plugin code is not importable from app code (`sp-plugin-standalone`, ADR-065/130): the Design
  placed the shared helper in `plugins/sp/lib`, but both hook points live in `packages/app`, so the
  single shared spelling landed in `packages/app/src/workflow/consumer-compat.ts`. Record such a
  design deviation explicitly in the task's Solution scope note.
- Verify on a fixture, not the live downstream project: throwaway project roots under the OS tmp
  dir, driven through the real CLI and the real `verifying` entry, pin both directions (stale
  consumer → named diagnosis + non-`done`; migrated consumer → PASS receipt → `done`) plus the
  genuine-FAIL distinguishability case.

**Errors fixed / gotchas**

- Root cause pair, both plugin-owned: (R-a) no compatibility check for a consumer over the bundle
  surface; (R-b) the migration path was never delivered to consumers carrying a project-layer
  `feature-verification.yaml` override (the bundled definition owns the pass end to end since the
  receipt pass moved into the app, `efd78f058`).
- The implement hop's diff-scope guard (0487 R1) rejected the app-side hook points as out-of-scope;
  resolution was to widen the task's declared execution surfaces explicitly — widen, not bypass.
- Rejected alternatives worth not re-litigating: re-exporting retired seams (reverses an accepted
  decision, `8f51a752d`); static analysis of interpolated shell commands (cannot model shell
  variables); a preflight duplicate of name resolution (two resolvers that can disagree make the
  preflight a liar).
- Deferred residuals (P3/P4): recognition bounded to `.spur/`-rooted consumers; a multi-script
  override can name the wrong consumer (`definitionConsumerScript` takes the first); a consumer
  emitting the 1120 guard's wording stays unclassified; a relative `workdir` silently disables
  recognition in `projectConsumerScript`.

**Doc-sync lesson**

- Widening a failure surface (denial + appended named diagnosis) is a T3 non-UI boundary-behavior
  change: sync the owning `docs/design/` satellite (`workflow-execution-economy.md` receipt
  contract) and bump `updated_at`; leave `00`/`03` untouched when the fail-closed invariants they
  assert (ADR-135, `03 §12.2`) are unchanged. An index pointer whose satellite title did not change
  needs no ceremonial `04_DESIGN.md` edit.
# Working learnings — batch `sp/runall-1190-1191-1192-c4a1` (feature F43, ADR-137)

The `deprecated` task-status vocabulary and its freeze. Slices 1189 (vocabulary + lifecycle graph),
1190 (freeze guards), 1191 (derivation, routing, Board), 1192 (doc/skill/audit closure). Everything
below was re-read from this tree — the task records, the `.spur/run/*` receipts, the per-run
narrative in `.spur/memory/runs/`, and the cited source — not copied from the batch brief.

Dates: commits and document `updated_at` values are America/Los_Angeles (PDT, UTC−7);
`.spur/memory/runs/*.md` and `.spur/run/*.json` stamps are UTC. The batch is one working day,
2026-10-13 PDT.

## 2026-10-13 — WBS 1189 (context: vocabulary + lifecycle graph)

- Appending one enum member (`TASK_STATUSES`, `packages/domain/src/planning/schema.ts:28`) forced
  exactly two compile fixes, because both consumers are total `Record<TaskStatus, …>` maps: the CLI
  board title map (`apps/cli/src/commands/task.ts:80`) and the batch-verdict not-started map
  (`packages/app/src/services/task-verdict.ts:546`). Exhaustive record types are the cheap half of a
  vocabulary change — `TS2741` names every consumer the compiler can see; the hand-maintained lists
  (see 1191) are the expensive half.
- `normalizeTaskStatus` throws for any key missing from the alias map, so the identity alias
  `deprecated: 'deprecated'` (`packages/domain/src/planning/schema.ts:169`) is mandatory, not
  cosmetic; `normalizeTaskStatusSafe` needed no branch.
- The lifecycle graph is the only owner of a task's legal moves
  (`config/workflows/task-lifecycle.yaml`): `deprecated` is non-terminal, admitted from `backlog`,
  `todo`, `wip`, `testing`, `blocked` and `done`, exiting only to `todo` (un-deprecate) or `cancelled`
  (removed), with `terminalStates: [cancelled]` untouched. Refusal is graph denial, not a service
  branch.
- Guard-pairing gotcha already carried in that YAML's header (from task 0758): `requestTransition`
  selects the single `(from, to)` transition, so a guard-paired sibling edge for the same pair
  silently denies the whole forward path. Pair guards only in auto-run pipelines, never here.

## 2026-10-13 — WBS 1190 (freeze guards)

- The design's surface list was wrong about the dependency writer, and only an empirical probe
  caught it. The satellite asserted there was no `dependencies`-validating branch in
  `task-service.ts`; round-1 review reproduced a NEW edge being written onto a deprecated task
  (exit 0, scratch corpus) through `TaskService.mutateDependencies` — the reachable writer behind
  `spur task deps <wbs> set` (`packages/app/src/services/task-service.ts:1154`, refusal at
  `:1224–1227`). Remediation added the guard (P2 FAIL → fix). Lesson: enumerate every reachable
  writer of a frontmatter field before declaring a guard complete; the handoff payload
  (`depends_on_names` → frontmatter key `dependencies`) is not the only path to the file.
- The freeze is prospective by construction: an edge that already exists when a task is deprecated is
  reported (`L4.task-deprecated`), never dropped or rewritten. That single decision shapes the guard
  (`if (current.includes(v)) continue;`), the finding severity and the tests.
- The exempt write set deserves the same explicitness as the freeze: `record`
  (Testing/Solution/Review), `migrate-anchors`/verdict writes and `update <wbs> --section <any>` keep
  landing (the section write returns with a freeze warning); only status-moving writes and new
  dependency edges are refused. Refusing the evidence hops would strand the audit trail.
- "The default verdict path" is a cwd trap in a refusal test: `spur task record` defaults to a
  cwd-relative `.spur/run/<wbs>-verdict.json` (`packages/app/src/services/task-record.ts:75`), so
  from the repo root a full-suite run picks up a real verdict artifact and renders Testing before the
  refusal the test is asserting. Pin `verdictFile` into the fixture root — the pin and its reasoning
  are at `packages/app/tests/services/task-record.test.ts:3237–3250`, verified 148/148 from both
  `packages/app` and the repo root.
- A doc-vs-code contradiction created by your own remediation is a finding, not a detail. 1190 broke
  the satellite's §2 claim ("it does not exist") by creating the branch, and the reviewer recorded it
  as an OPEN documentation finding instead of accepting it. It was still open at wrap time (see the
  doc-sync section) — a remediation that invalidates a design claim owes the doc edit in the same
  slice.

## 2026-10-13 — WBS 1191 (derivation, routing, Board)

- The derivation terminal test is a closure, not an enum member: `packages/app/src/services/feature-service.ts:490`
  now reads `st === 'done' || st === 'cancelled' || st === 'deprecated'`, and the neighbouring
  filters (`doneTasks` → `done` only, `activeTasks` → `wip`/`testing` only) were deliberately left
  alone so the "at least one done" rule keeps its meaning. Changing one predicate in that function
  moved the reopen, all-terminal, blocked and proposal consumers at once.
- A hand-maintained complement of an enum drifts, and it fails visibly: the Board's
  `OFF_TRACK = new Set(['blocked', 'cancelled'])` (`apps/web/src/modules/task-kanban/TaskDetail.tsx:30`)
  was the round-1 P3 that blocked the review→verify guard — a frozen task rendered five empty phase
  bars. The remediation added `deprecated`; the reviewer's standing recommendation is to derive it
  (`TASK_STATUSES.filter((s) => !LIFECYCLE.includes(s))`). Same class of second vocabulary:
  `matrixStatusSchema` (`packages/domain/src/planning/task-skeleton.ts:39`, still 7 statuses, docstring
  says "all 7") and the mirrored `apps/cli/schemas/section-matrix.schema.json:56`.
- Deriving one actions table per module beats re-listing: `apps/web/src/modules/task-kanban/task-actions.ts:10,22,44`
  holds `TASK_STATUS_ACTIONS` / `TASK_ACTION_LABELS` / `TASK_FSM_TRANSITIONS` keyed by the canonical
  `TASK_STATUSES`, replacing three inline tables in `TaskDetail.tsx`. Its test derives the legality
  floor `LEGAL_TARGETS` from `config/workflows/task-lifecycle.yaml`, so "the Board never offers a
  transition the graph refuses" is asserted against the graph rather than restated.
- Two review rounds found two distinct defects created by the same change, and the fix budget
  (`qualityGateMaxFixAttempts=2`) was exceeded with each round finding something new: the off-track
  membership, then the doc corrections (`execution-batch.md`, `routing-table.md`). A status added to
  an enum needs a sweep of every set/list/complement that names statuses, not just the compile-error
  sites.
- Browser verification of a Board change is cheap and was done: real headless Chromium against the
  built board on a throwaway root, checking the deprecated lane icon, colour, filter membership and
  the deprecate/undeprecate action set.

## 2026-10-13 — WBS 1192 (doc/skill/audit closure)

- Documentation closure must delete the driftable list, not update it. The `spur-cli` task reference
  dropped its `backlog … cancelled` enumeration and now points at `TASK_STATUSES`, the shipped graph
  and the design satellite; the concrete operator-facing facts (legal edges, both freeze guards, the
  exempt write set) stay inline. Updating a list in place is how the next status addition recreates
  the same finding.
- An "audit only / no edit needed" row is only evidence if it names the read that proves it. S2
  (contracts), S4 (init template), S14 (plugin scripts) and S15 (persistence) were re-read and
  falsification was attempted; every row carries the command or `file:line` that produced its
  no-edit verdict. Those rows are the ones that survive into arbitrary future readings.
- A design satellite's anchors rot on contact with implementation. 1190/1191 shifted
  `task-service.ts` (auto-walk `1834–1915` → `1883–1964`), `idea-handoff.ts` (resolver `221` → `256`)
  and `feature-service.ts` (closure `486` → `490`), so the closure slice had to repoint six rows.
  Where a whole-line-number audit is available (`rg -n`), one pass beats trusting the previous
  reading — and one anchor still landed six lines off (`scaffold-manifest.ts:33` vs the `:39`
  declaration), proving the point.
- The ADR status line is a two-stage write: the design stage files the ADR with "implementation
  pending" and the closure slice flips it to `Accepted (implemented)` only after every guarded slice
  is `done` with a PASS verdict (`docs/00_ADR.md:2314`). Never flip it from the plan alone.
- An AC row's evidence type is load-bearing. `applyAcceptanceCriteriaEvidenceRule`
  (`packages/app/src/services/task-verdict.ts:388–410`) downgrades a `MET` row to `PARTIAL` when the
  AC id carries no `[non-behavior]` / `[docs-only]` / `[advisory]` / `[non-core]` marker and the
  evidence type is not `test`/`command`. AC8 shipped as `static-ref` and was downgraded; the repair
  changed the type to `command` and listed the three commands actually run. Aliases `static`, `doc`,
  `docs`, `documentation` all normalize to `static-ref`.
- An unescaped `|` inside a markdown table cell splits the cell before any reader sees it: the AC8
  evidence row lost columns to a bare `backlog|todo|wip|...`, and the verdict parsed short until the
  pipes were escaped (`docs/tasks5/1192_...md:112`). Escape pipes inside evidence cells.
- Deferrals have mechanics worth knowing: residual-scan settle files a `NNNN_residuals-from-<wbs>.md`
  backlog skeleton for deferrable items and leaves it unlinked so a deferral can never hold the
  completing feature open (1201 from 1190, 1202 from 1192). P4 advisories are dispositioned inside the
  task's own `## Review` table (`ACCEPTED` / `OPEN` / `DEFER(reason)`) instead of being filed — and an
  `OPEN` documentation disposition is a real hand-off to the wrap, not a closed item.

## 2026-10-13 — process and gate behavior (shared across 1190–1192)

- `sp-runtime-path` bans the literal `config/(plugins|rules|tasks|templates|workflows)` across
  `apps/**`, `packages/**` and `plugins/sp/**` at severity error
  (`config/rules/boundary/sp-runtime-path.yaml:29`), with a deliberately blanket scope: comments,
  JSDoc and markdown count, and it runs on every pre-check. It bit two of the three slices — 1191 via
  two new comments (`task-actions.ts:6`, `task-actions.test.ts:50`) and 1192 via a skill reference
  (`plugins/sp/skills/spur-cli/references/tasks.md:132`). Use `.spur/workflows/...` for runtime paths
  or name the graph in prose; never restate the build-time `config/` path in agent-facing text.
- The residual review gate is strict about two things. P1–P3 review findings are `blocking` unless a
  deferral with a non-empty reason reclassifies a P3 (never P1/P2), and `blocking > 0` downgrades
  PASS→PARTIAL (`packages/app/src/services/residual-scan.ts:216–232`). Separately,
  `reviewContractViolations` blocks a finding whose cell matches a claim marker without a same-cell
  citation (`residual-scan.ts:335–360`): markers include `@scope/name`, `node_modules/`, a `1.2.3`
  semver claim and a backticked function-call-shaped token; accepted citations are a backticked
  `path:line`, a `` `path` line N `` form, a bare `path.ext:line` or a URL
  (`packages/app/src/services/verify-answer-lint.ts:239–257`). A missing single
  `**Confidence:** HIGH|MEDIUM|LOW` line is also a violation. 1191 paid for this twice: a P3
  left un-dispositioned plus an OFF_TRACK defect failed the review→verify guard, and a round-3 report
  row that quoted a backticked call token needed a driver-side citation repair.
- False fails under foreign load are the norm on this host, and the receipt is the asset. 1190 lost
  four runs (3/11390, 2/11390, 5/11390, 1/11390 — every failure a 15–120 s timeout, each file green in
  isolation, with foreign full suites and a `--test-worker` run at load average up to 50); 1192 lost
  two (1/11412, then 3/11412 under three concurrent foreign suites) and re-ran in a quiet window
  (load 5.6). Each FAIL receipt was renamed rather than deleted — the no-progress guard skips a
  recheck when a FAIL receipt already exists at the same input digest, so preserving it (and
  recording why it was a false fail) is what unblocks the re-run. The durable environment adaptation
  was the same tier with `--parallel=2 --max-concurrency=2 --timeout 120000`.
- A zero-fail suite can still fail the gate on per-file coverage. 1190's decisive run had `0 fail`
  and exited 1 on a per-file coverage shortfall
  (`packages/app/src/services/planning-admission.ts` funcs=87.50 lines=88.78, below the 90 threshold);
  the repair added three cases covering the new ADR-137 branches — `quickReadiness` deprecated skip and
  force, the deprecated-dependency block and its remedy, `preflightTask`'s deprecated STOP row — for
  95.9% line coverage. New refusal branches in a service are coverage-visible immediately.
- Keep scratch artifacts out of the verify answer. 1190's answer cited probe-anchor placeholders
  (`bar.ts:1`) to prove the scratch corpus worked; the record hop re-quoted them into `## Testing` as
  two `L4.anchor-unresolved` errors, costing a citation-hygiene repair. Cite the committed tree.
- One documented package quirk: `plugins/sp/tests/inline-run-setup.test.ts` fails 2/22 at bun's
  default concurrency (20) and passes 22/22 at the gate's `--max-concurrency=2`; the file is untouched
  since base and its 23 `test.concurrent` cases over-subscribe it standalone. Read it as a harness
  artifact, not a regression.

## 2026-10-13 — wrap doc-sync (this stage, WBS 1190–1192)

- Doc drift after a vocabulary change concentrates in enumerations, and the closure slice's own
  owner list is not the corpus list. 1192 fixed the owners it was told to fix; the wrap still found
  stale task-status enumerations at `docs/design/planning-workflow-contracts.md:30` (the
  `task-lifecycle.yaml` state row, while its `feature-lifecycle` sibling already carried `deprecated`),
  `docs/design/e2e-workflow-for-system-development.md:95` (the lifecycle FSM node),
  `docs/design/server-side-adjustment-design.md:1283` ("the 7 canonical task statuses"), and outside
  the key-doc set at `docs/help2/task.md:97`, `docs/help2/daily-development-workflow.md:41` and
  `docs/help/cmd_task.md:177`. `docs/design/planning-record-contracts.md` §7.3.3 and the live-task set
  (`backlog|todo|wip|testing|blocked`) were already correct and needed no edit.
- Two deferrable P3 residuals were waiting for exactly this stage: 1192 deferred
  `planning-workflow-contracts.md:30` and the satellite's six-line anchor slip
  (`scaffold-manifest.ts:33` → `:39`) to follow-up task 1202, and 1190 left its satellite-contradicts-
  code finding `OPEN`. A wrap doc-sync is the natural closer for doc-only deferrals whose fix is
  verifiable from the tree; the source-code half (`task-skeleton.ts:39`) stays with the follow-up.
- Repair scope from the constitution held up in practice: content edits belong to the doc whose
  meaning changed (T3/T9 — detail first, index only if its own pointer changed), dates are refreshed
  only where content changed, and `docs/04_DESIGN.md` needed no edit at all because its F43 index row
  was already present and correct. A no-op on a target file is a valid outcome, not a failure to look.
- `docs/help/` and `docs/help2/` are gated only on nouns/verbs/flags
  (`plugins/sp/tests/help-docs-parity.test.ts`), so their hand-written status prose can go stale
  silently and no gate will say so — a gap worth a future rule, not a wrap-stage edit.

**Verification added.** 10 claims checked: 9 HIGH, 1 MEDIUM (`--bare` — option accepted by git but push semantics not replayed). All API claims now carry a primary-source citation: the installed git 2.55.0 binary (replayed, not assumed), in-repo source lines, root `package.json`, and the constitution. No LOW-confidence claims remain; nothing rested on memory alone. Updated artifact at `.spur/run/04f7df7c-b682-4c89-8cb1-47ff98da79b5-wrapup-learnings.md`.

# Wrap-up learnings — batch 1214, 1215

## 2026-10-16

### 1214 — Preserve destructive git guards with global options across hook hosts

- Root-cause pattern: a policy classifier anchored on `git` immediately followed by the subcommand silently misses every invocation with global options (`git -C . push --force` classified safe). When a guard anchors on executable+verb adjacency, replay option-prefixed forms before trusting it.
- Fix at the shared seam, once: one bounded lexical strip inside the single shared `classifyCommand` fixed every hook host at once. Per-host regexes were explicitly rejected and would have re-fragmented the policy.
- Match the real tool's grammar, verified against the installed binary: git treats glued short forms (`-C.`, `-cfoo=bar`) as usage errors, so the whitelist covers only separated `-C <path>` / `-c <name>=<value>` and `--git-dir[=<path>]` / `--work-tree[=<path>]` (git 2.55.0 confirmed).
- Span-local replacement (rewrite only the matched option span back to `git`, leave every other byte intact) preserves command boundaries and quoted values; classification must never expand shell substitutions or spawn git.
- Comment-only edits to a registered hook entry keep host-visible output byte-identical — a cheap, checkable proof of "no adapter behavior change" (`git diff -U0` non-comment added lines = 0).
- Adapter-parity test pattern: spawn the real hook entry for every row of the policy matrix so host conformance is driven from one table instead of per-host test copies.
- Gotcha (residual, filed as 1216): the option whitelist covers only the four enumerated forms; other valid git global options (`--no-pager`, `-p`, `--bare`, `--namespace=…`) still bypass the prompt. Line-continuation invocations (`git push \` + newline + `--force`) are unseen by all git patterns, pre-existing.

### 1215 — Bind builder PR operations to the caller execution context

- Root-cause pattern: the CLI adapter forwarded only argv and the output sink; the application `spawnRunner` used process-global cwd/env, so git/gh resolved the process repository instead of the CLI-selected one. When absorbing a script spine behind a CLI noun, thread the caller execution context — forwarding argv alone is not absorption.
- Fix pattern: one narrow optional context `{ cwd?, env? }` threaded through the spine; the default runner binds cwd/env per invocation via closure (`createSpawnRunner(context)`), never `process.chdir` or `process.env` rewrites. Relative `--status-file` paths resolve against the same context cwd with `path.resolve`; absolute paths stay absolute.
- Keep the test seam compatible: `injectedRunner: CommandRunner | null` with `null` meaning "bind the context-bound default" kept every existing argv-only test stub working without rewrites.
- A git-only `-C` patch is insufficient when the spine also shells `gh` and writes files — bind at the runner seam so every external command and file write inherits the context.
- Test pattern worth reusing: two real throwaway git repos plus a fake `gh` binary on PATH; assert correct root/branch/env, relative-vs-absolute status placement, refusal for an explicitly selected non-git directory, and process cwd/env unchanged after both success and failure.

### Cross-task conventions and gotchas

- Bug fixes restoring an existing contract need no ADR (constitution §6.1); a satellite detail edit with an unchanged index pointer is synchronized (§5) — the wrap doc audit for this batch correctly produced zero edits.
- Gate evidence discipline: record `.spur/run/<wbs>-check-receipt.json` and a test-gate log so later verify/review steps cite the receipt on the same tree digest instead of re-running the full gate.
- Coverage bar: ≥90% line and function per measured changed file; both tasks landed the changed files at 100/100.
- `bun run plugin-smoke` (standalone plugin surface + superskill install dry-run) is not part of `bun run spur-check` — run it explicitly when touching `plugins/sp` hook/lib surfaces.
- Deferred residuals get their own task files (1216/1217 were filed from the 1214/1215 reviews) rather than silently expanding scope mid-pipeline.

## Claim verification (2026-10-15, this session)

| # | Claim | Source citation | Confidence |
|---|-------|-----------------|------------|
| 1 | Git glued short forms are usage errors; `-C <path>` and `-c <name>=<value>` are separated-only | Installed binary, git 2.55.0: `git -C. status` → `unknown option: -C.`; `git -ccore.hooksPath=/tmp/x status` → `unknown option:`; usage line prints `[-C <path>] [-c <name>=<value>]`. Reference: git.git `Documentation/git.txt` (global options) | HIGH |
| 2 | `--git-dir` / `--work-tree` accept both `=<path>` and a separated value | git 2.55.0: `git --git-dir=/tmp/x rev-parse …` and `git --git-dir /tmp/x rev-parse …` both proceed past option parsing to repository lookup | HIGH |
| 3 | Option grammar + span-local strip (`GIT_OPTION_VALUE`, `GIT_GLOBAL_OPTION`, `GIT_WITH_GLOBAL_OPTIONS`, `stripGitGlobalOptions`) | `plugins/sp/lib/destructive-policy.ts:132,140,147,158-160` | HIGH |
| 4 | Destructive subcommand patterns stop at `[^\n]` → line-continuation invocations stay unseen (pre-existing residual) | `plugins/sp/lib/destructive-policy.ts:104,108,110,120` | HIGH |
| 5 | Residual bypass: non-whitelisted global options still classify safe | Replayed this session: `classifyCommand("git --no-pager push --force")`, `"git -p push -f"`, `"git --namespace=x reset --hard"` → `null`; `git --no-pager`/`-p`/`--namespace=x rev-parse` all accepted by git 2.55.0; the `-C` control → destructive label | HIGH |
| 6 | `--bare` is also accepted by git but outside the whitelist | Option accepted (failure occurs at repository resolution, not option parsing); push semantics not replayed | MEDIUM |
| 7 | Runner binds cwd/env per invocation: `spawnSync(..., { cwd: context.cwd, env: context.env ?? getEnvVars() })` | `packages/app/src/services/pr-review/index.ts:130-133` | HIGH |
| 8 | `path.resolve(cwd, p)` roots relative paths at cwd and leaves absolute paths absolute | Replayed: `path.resolve('/a','rel.txt')` → `/a/rel.txt`; `path.resolve('/a','/abs.txt')` → `/abs.txt`. Reference: Node.js `path` API docs | HIGH |
| 9 | `bun run plugin-smoke` is not part of `bun run spur-check` | root `package.json` scripts: `spur-check` = `bun run lint && bun run spur-check:tests`; `plugin-smoke` is a separate script | HIGH |
| 10 | Contract-restoring bug fixes need no ADR | `docs/99_PROJECT_CONSTITUTION.md` §6.1 (project authority) | HIGH |
# Wrap-up learnings — L1 batch (branch topology + PR review)

Date: 2026-10-16 · Branch: sp/runall-l1-05cd · Tasks: 1218, 1219, 1220 (all done, verify PASS)

## 2026-10-16 — 1218 (`spur builder show-branches`)

- **Public-surface consent is a same-commit obligation.** A new `spur builder` verb requires a
  governance §3 amendment recording audience + surface + justification (`docs/design/harness-surface-governance.md`),
  the `sp:spur-cli` `references/builder.md` verb map, both help trees (`docs/help/cmd_builder.md`,
  `docs/help2/builder.md`) and `docs/help/spur-cli-matrix.md`. `plugins/sp/tests/help-docs-parity.test.ts`
  enforces the parity, so a verb added without all of these leaves the baseline gate red.
- **Reuse the existing `CommandRunner` seam.** git collection lives in `packages/app/src/services/branch-topology/`
  (`collectBranchTopology` + pure `render*.ts`) behind `createSpawnRunner`/`setCommandRunner`; the CLI
  (`apps/cli/src/commands/builder/show-branches.ts`) owns only flags, validation and exit codes (ADR-021).
  Do not add a second git-exec helper for a new read-only report.
- **mermaid `gitGraph` places commits in statement order — the base line must be age-ordered.** Emitting
  the window oldest→newest with the tip last, and every fork point deeper than the window *first* (deepest
  first), is the fix (`f8cef56c0`); otherwise a base commit can render right of a newer one. The layout
  claim is `mermaid@11.15.0` behaviour, pinned at `apps/web/package.json:28`.
- **Every `commit id:` must be globally unique or mermaid collapses two lanes into one node.** The `+N
  earlier` summary node collided across equal branches until it ran through the same id de-duplication
  helper as the rest (`1a68a4c59`); id sanitization is `[A-Za-z0-9._/-]` keep, else `-`, quotes stripped,
  truncate to 40 chars, then de-duplicate. Adversarial theme input (`"'; alert(1); //"`) renders inert.
- **A "per-branch fork node" was a phantom.** A fork point the window already draws is one of its own
  commits, so no per-branch fork statement exists — the design §3.1 wording was corrected (round 2 P3),
  and round 3's `emittedShas` state was dead and removed with no test asserting it.
- **Coverage-visibility trap for CLI modules whose only E2E driver spawns a child process.** `show-branches`
  is exercised end-to-end by `apps/web/tests/branch-topology-graph.heavy.test.ts`, which spawns the CLI as a
  subprocess and parses/renders the emitted graph with the pinned `mermaid@11.15.0` (happy-dom + DOMPurify
  shims); because the driver is out-of-process, the CLI module's own in-process coverage stays invisible to
  the normal suite — the heavy run is the real proof (`bun test --config=bunfig.heavy.toml
  apps/web/tests/branch-topology-graph.heavy.test.ts`).
- **Getter complexity is measured, not guessed.** Collection is ~144 git calls for 36 refs (3 per-ref
  commands before `--limit` truncates), so the flagged deepening is sort-then-collect, not a new flag.
- **Advisory edges that are literally true but surprising:** `--max-commits` is silently capped at
  `GRAPH_COMMIT_WINDOW` (10); `--limit` can truncate the base row itself; a dangling `refs/remotes/origin/HEAD`
  ends the base chain one link early; an unborn HEAD exits 1 with the derived-base message. Recorded, all
  non-blocking.

## 2026-10-16 — 1219 (flat `builder pr-<verb>` verbs + four-state `pr-review.yaml`)

- **A pass-through `pr [argv...]` with `allowUnknownOption(true)` is not a verb surface.** Replacing it with
  four flat verbs (`pr-status`, `pr-check`, `pr-open`, `pr-review`) gives per-verb `--help` and Commander
  flag validation; the hidden one-release alias prints one stderr deprecation line and runs the unchanged
  pass-through.
- **Compose ops in-code, don't shell out again.** `runPrVerb(verb, opts, sink, ctx)` sequences the existing
  `cmd*` operations and embeds each op's `--json` record in one object per verb; `pr-review.yaml` shrinks to
  check → precheck → open → review because the request record stays in-process (no `prSince`/`prHead`
  file-var plumbing).
- **Two independent flag substitutions, never concatenated.** `mode`/`noWait` must expand to separate
  `$(…)` words separated by a space so `submit`/`noWait=true` both emit `--no-wait` and `--no-wait --force`
  never becomes `--no-wait--force` (which Commander rejects → no status file → `FAIL` fallback → `failed`).
  All six `mode`/`noWait` combinations are pinned.
- **Exit-code truth lives at the verb, not in the task table.** `pr-check` exits 2 on `BLOCK` (matching the
  retired `hygiene` op and the design), while the workflow's `check` guard accepts only `PASS|WARN` — so
  `BLOCK` routes to `failed` under either reading. The task-file cell that said "0 on … BLOCK" was the
  outlier and could not be edited by the change.
- **`--status-file` is not free of environment assumptions.** `writeStatus` uses `writeFileSync` without
  `mkdir`, so a fresh relative path exits 2 (`ENOENT`); the workflow always runs `mkdir -p .spur/run` first.
  `pr-status --status-file` is accepted for symmetry but writes nothing (read-only).
- **Artifact-shape change is a compatibility risk.** `.spur/run/<runId>-pr-findings.json` moved from the
  collect record to the composed `{ ok, verdict, request, findings }`; no tracked consumer reads the removed
  fields, but an *installed* plugin copy or external script parsing `.pr`/`.url`/`.head` would break.
- **The composition reaches ops through string/IO, not a typed seam** (`runVerbOp` swaps the module-global
  `io`, then `parseArgs` re-parses built argv) — sound for a single-caller CLI process; the deepening is to
  carry a sink + pre-parsed `ParsedArgs` on `SpineRuntime`.

## 2026-10-16 — 1220 (local-first `/sp:dev-pr-review` status/review/fix)

- **Never claim a prerequisite the tool does not honour.** The round-1 P3 was a false "the local paths need
  only `git`" claim: `pr-check --scan-only` still resolves the repository through `gh`
  (`cmdHygiene` → `preflightContext`), so step 1 of the local route cannot run gh-less even though the review
  body itself needs no `gh`. The fixed prose names every gh-gated path and what genuinely needs only `git`.
- **A hard failure is not a `BLOCK` — give it its own stop branch.** Step 1 of `review` has three outcomes:
  `PASS`/`WARN` continue, `BLOCK` stops, and a hard failure (exit 2, e.g. `gh CLI missing or
  unauthenticated`) stops with the tool's message plus a one-line remedy, explicitly "not a `BLOCK`". Collapsing
  failure into BLOCK hides a fixable environment error behind a security-style gate.
- **Frozen surface: three modes, one replacement map.** `status` (default, read-only), `review` (local by
  default; `--codex` opts into the GitHub spine), `fix`. Retired modes print one notice then the replacement
  (`full`→`review --codex`, `submit`→`review --codex --no-wait`, `rerun`→`review --codex --force`,
  `collect`→`status`; `rules` drops with a `sp:cc-magents` pointer); `pipeline_steps` updated to match.
- **Local-first fix discipline:** collect findings before editing, validate/classify each and list rejections,
  make the smallest coherent fix, verify, one focused defect-named commit, normal push only — never force.
  `pr-review --codex` keeps `pr-review.yaml` as the single SSOT with the YAML-wins rule.
- **Mode mapping is lossy by contract.** `--force` and `--no-wait` both collapse onto the single `mode` var,
  so `review --codex --force --no-wait` drops one flag; the implementation is faithful to the frozen design,
  so this is a known contract gap, not a deviation, and no gate covers it.
- **The command stays a thin wrapper.** One `Skill(skill="sp:pr-reviewing")` delegation, no re-implemented
  review dimensions, no new `spur` verb; `superskill command evaluate`/`skill evaluate`, `plugin-smoke` and the
  plugin suite are the gates.
- **Not installed = not live.** The implementer did not run `superskill install sp`, so the operator's installed
  adapter kept the v1.0 seven-mode surface until the next install; generated adapters are gitignored build
  outputs and are never hand-edited.

## Cross-cutting conventions and corpus-lint forms (2026-10-16, tasks 1218/1219/1220)

- **Verification citations the corpus lints:** an AC row's `id` must carry the full scenario title
  (`"AC1 — <scenario title>"`), not just `AC1`; test/command citations must be **repo-root-relative** paths
  (`apps/cli/tests/...`, `packages/app/tests/...`) with `path:line` (or `path:symbol`) anchors.
- **Behavior-bearing AC rows need executable evidence** or an explicit non-behavioral marker; the
  evidence-rule check fails the row otherwise.
- **Feature acceptance criteria are Gherkin scenarios** (feature-L1 R1–R14 with `# covers:` interfaces) that
  the task ACs mirror; `docs/features/**` and `docs/tasks/**` are corpus, written only through their tools.
- **Doc-ownership drift probe** flags any changed path matching a doc-owned surface (contracts, CLI commands,
  config, workflow YAML, plugin commands/skills/hooks, `docs/00_ADR.md`/`03`/`04`, `docs/design/**`), so a code
  change that touches a documented verb always routes wrap-up to the full doc-sync path.
- **Design satellites follow detail-then-index:** update `docs/design/<slug>.md` first (flip `status:` from
  `proposed` to `implemented` when the batch ships), then the `docs/04_DESIGN.md` index annotation — never a
  second status ledger, and never re-add a deliberately delinked row (`repo-wide-tests/adr-supersession.test.ts`
  pins that `docs/04_DESIGN.md` stays free of `spur-team-mode-design.md`).
- **Tabular data with `|`-joined values must escape the pipe** (`PASS\|WARN\|BLOCK\|FAIL`) inside GFM table
  cells, or the row silently splits into extra columns.

## 2026-10-19 — Task 1254

- **Convention discovered:** the review stage emits two artifacts with different consumers — the `## Review` section (finding dispositions → `deriveReviewConfidence`) and the captured certification answer (requirement/AC evidence → `deriveVerifyConfidence`). The captured answer may carry exactly one `Confidence:` line, and it must be the evidence-derived one.
- **Gotcha:** the YAML `agent.run` prompt has a 1000-character composition cap (ADR-115); the exhaustive vocabulary belongs in the owning producer doc (`super-reviewer` Output Format) with the prompt pointing at it.

## 2026-10-19 — Task 1255

- **Pattern that worked:** a model chosen for the selected executor (caller override or pin model) binds to the attempt it was chosen for; any replacement dispatches the replacement's own model. Scope it to the attempt (`attempt === 0`) instead of tracking provenance.
- **Pattern that worked:** capability requirements filter the role walk using the same evaluations as the pre-spawn guard, so selection and admission answer one question; explicit pins stay unfiltered and fail closed at the guard.

## 2026-10-19 — Task 1256

- **Root cause pattern:** the engine's terminal `reason` carries the failing action's error TEXT but not its KIND, so every ordinary run closure classified agent failures as `failed-check`. Track the causal action identity at the boundary the decorator already observes, clear it on progress, consume it at close.
- **Gotcha:** bun's coverage instrumentation counts a **class declaration** as a function unit it never enters, so a file whose measured baseline is 100% functions cannot reach it. Use a factory returning closures instead of a class in a coverage-measured file.

## 2026-10-19 — Task 1258

- **Gotcha:** SQLite permits a NULL TEXT primary key, so `DELETE … WHERE id IN (SELECT id …)` silently matches nothing for rows inserted without an id. Bound retention deletes on `rowid`.
- **Convention discovered:** no index backs the retention age columns; an `ORDER BY` in the bounded selection buys a sort for no benefit — every eligible row is equally purgeable.

## 2026-10-19 — Task 1259

- **Convention discovered:** in the async launcher, only the engine's own `Run not found:` observation means "not registered yet". Everything else is a read failure: report it, never infer a deadline, never replay.
- **Gotcha:** a deadline proves only that registration was not confirmed — the detached worker may still be starting, so the diagnostic must say that and point at `workflow list` / `trace` instead of recommending a rerun.

## 2026-10-19 — Task 1260

- **Convention discovered:** review/verify distinctness is a property of the ACTUAL attempt, not the pre-dispatch pin; evaluate it in the executor's `beforeDispatch` hook, which now carries `{agent, executor, model}`.
- **Gotcha (test pattern):** an action-level fixture that fakes `runTraced` must invoke the supplied `beforeDispatch` hook, or a per-attempt policy looks untested. Wrap the dispatch call so a policy refusal is a failed action rather than an unhandled exception.

## 2026-10-19 — Batch gotchas (1254–1260)

- **Gotcha:** bare `path:line` anchors in the captured review answer propagate into `## Testing` and fail the `--as done` gate. Always cite repo-relative paths in review answers, including inside explanatory prose.
- **Gotcha:** the residual sweep only downgrades; unticked `### Plan` boxes at close time downgrade the verdict to PARTIAL and make `done` unreachable. Tick the Plan before the pipeline close, not after.
- **Pattern that worked:** driving the task pipeline inline with `executor: host` — `workflow run --json` returns one work item per `agent.run`, and the stage completes by writing `{runId,state,executor:'host',outcome:'done',files,reason}` to `.spur/run/<runId>/receipts/<state>.json` and passing that path to `workflow continue --answer-text`.

## 2026-10-19 — P1 batch (1262, 1263, 1264)

### Conventions confirmed
- **A `fail-open` invariant needs its own test at the boundary, not at the seam.** Twice the
  interesting defect was on a side path: the worktree ledger transfer (runs persisted, their
  `system_events`/`decision_logs` dropped) and the outcome write (a bus emission that a detached tap
  could drop while the verb reported `recorded: true`). Both were found by writing the row-level
  test first, not by reading the wiring.
- **A decision that always answers its own fallback adds no information.** `review-failure-class`
  (15/15 `fix`) and the 24/24 `true` replay of `task-semantic-risk` are the same shape. When a
  catalog entry's answer set collapses onto the fallback, the routing change is zero and the cost
  is one maker call per visit; measure `outcomes`, not just acceptance.
- **A resampled maker's confidence is unanimity, not calibration.** A 0.8 floor plus a
  k-sample vote means "every sample agreed". Writing the floor as "at or above HIGH" (rather than
  "at or below") is the property that keeps an accepted answer from displaying as MEDIUM.
- **`String(value)` is the join key for catalog outcomes.** A noul decision's row stores the label
  (`"yes"`/`"no"`), never a boolean, so a `jq '.value == false'` projection silently never fires and
  an `outcomeMap` keyed on `true`/`false` must be quoted in YAML.

### Errors fixed (worth remembering)
- **The inline pipeline digest changes when the task edits its own pipeline.** Resuming a host run
  after editing `config/workflows/task-pipeline.yaml` is *consented definition drift*: `workflow
  continue --force` records `resumeDefinitionDigest` and keeps the launch identity. Without
  `--force` the resume refuses, which reads like a corrupt run.
- **`task verdict` expects declared identities.** `Req` cells must be the bare id (`R1`) and `AC`
  cells the task's exact scenario titles; anything else fails the answer lint with "unknown
  requirement/AC ID". The `## Review` section additionally needs `Verdict:` and `Confidence:` lines,
  and the disposition cell must be a bare `ACCEPTED`/`DEFERRED` token for the derivation to read it.
- **Review-report contract violations are blocking, not advisory.** A finding cell that mentions a
  scoped package or a backticked call shape (`@scope/name`, `` `fn()` ``) without a same-cell
  `path:line` fails `spur task residual <wbs> review-gate`. Cite inside the finding text.
- **A full-suite gate can flake on a 20 s per-test timeout** under machine load: two different tests
  timed out in one run and passed in isolation in under a second. A retry is the honest response;
  do not weaken the assertion or the timeout.
- **ADR-115 composition caps count subshell commands.** An 11-command shell action fails the
  workflow composition gate (limit 10), so a derivation that needs more than a couple of
  `$(...)` calls belongs in a CLI flag (`--gate-status`) rather than in YAML.
- **A doc comment above an inserted `export interface` detaches from its function** and trips
  `every-export-has-tsdoc` in `test-post-check` after a green suite — the suite passing does not mean
  the gate passed.

### Patterns
- **Two-layer docs/tests obey a parity census**: a new verb needs `docs/help/cmd_<noun>.md`,
  `docs/help2/<noun>.md`, `docs/help/spur-cli-matrix.md` (row + both verb-count rows + summary
  counts), the JSON-envelope inventory count, and — for a new event — the `docs/design/event-tracking.md`
  §11 matrix row plus its presenter row.
- **A rescue seam belongs on the service context as one function returning `undefined` on every
  doubt**, so the executor never learns about catalogs and a failure to rescue is indistinguishable
  from not rescuing. Redact the full text, *then* tail it — the reverse order can slice a secret.

## Learnings — G11 inbox module (2026-10-20), tasks 1266–1269

### Schema and migration

- A rebuild migration (`DROP TABLE IF EXISTS` + `CREATE`) needs no table-absence guard, and it is the
  one declared exception to "populated DBs keep their rows": say so in the test that would otherwise
  assert survival, or the next reader thinks the rebuild is a bug.
- A new schema constant must not reuse a name a historical migration already exports. `INBOX_MESSAGES_SCHEMA_SQL`
  was the frozen 0001 DDL; the rebuilt table needed its own name (`INBOX_MESSAGES_TABLE_SQL`).
- Adding a step to the CLI migration list shifts every count assertion in `migrations.test.ts`
  (`CLI_MIGRATIONS.length`, per-suite applied counts, journal sizes). Expect to touch ~6 numbers.

### Transactions on Bun SQLite

- `drizzle`'s `db.transaction()` did **not** roll back through the ts-db runtime adapter in a probe: the
  write survived a thrown callback. An explicit `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` through
  `adapter.exec()` does roll back, and is what the inbox DAO uses.
- Two services over one adapter *will* interleave `BEGIN` and throw "cannot start a transaction within a
  transaction". Serialize with a per-adapter promise chain (`WeakMap<DbAdapter, Promise>`), not a
  per-DAO mutex — the DAOs are different instances over the same connection.

### Idempotency

- Checking `request_key` and then inserting is a TOCTOU race: the loser gets a raw
  `UNIQUE constraint failed`. Catch the driver error (prefer the typed `SQLITE_CONSTRAINT_UNIQUE` code,
  keep the text form as a fallback) and re-read the winner — otherwise a failed dispatch releases a
  write-slot claim for work that actually went out.
- Idempotency means the same *request*, not the same key: compare from/to/body/kind before replaying.

### Relay and events

- A bus-less service plus a ledger relay is coherent only if the tap skips the same prefix; otherwise
  every transition is persisted twice.
- A relayed row already **is** its v2 envelope, so the SSE handler must render it through
  `projectStoredSystemEventEnvelope`. Re-building the presentation from its `data` silently strips the
  summary and fields, and live then disagrees with history for the same row — a confusing bug to chase.
- Boot snapshot `latestSequence()` before following, or pre-boot history is re-emitted as live.

### CLI surface

- A CLI `main` invocation **closes** its DB connection. A test that seeds and then runs the CLI must
  share a file-backed `dbUrl`, not an in-memory handle.
- `FleetService` never reads config from disk: constructed without `spurConfig` it reports `missing` for
  every project, which turns any orchestrator branch into dead code. Pass `spurConfig` (and `roles`).
- A test that accepts either outcome (`code === 0 || code === 2`) hides a dead branch. Assert the
  resolved path and the refusal separately.
- A wait keyed on "the queue is empty" is not the same as "this message was consumed"; another consumer
  emptying a different row satisfies the first. Key on the row.
- Splitting a noun into a folder makes the `require-corresponding-test` rule demand one test file per
  module; the parity sweeps keep working because the reader concatenates the folder.

### Web / React

- A default prop of `api.inbox` is a **new proxy identity per property access** — as a dependency it
  re-runs effects forever (measured 4757 requests in 400 ms). Bind the client to a module constant, and
  test the **no-prop** wiring, which is the production path (`<Active />`).
- `mock.module` on a relative specifier is forbidden by the repo's `no-leaky-mock-module` rule: add an
  injectable prop instead of a module mock.
- Driving a controlled `<textarea>` through `fireEvent.change`/`input` does not update React state under
  happy-dom + React 19 here; assert structure and cover the calls at the contract layer.
- A retired top-level route is inferred from `RETIRED_ROUTES`; making it a live tab means deleting the
  redirect **and** regenerating `board-runtime.json` (`bun run build`), then updating the manifest test.

### Pipeline and process

- `spur task wrapup resolve --tasks` takes a **JSON array** string (`'["1266","1267"]'`), not a CSV.
- The review stage consumes its answer file: a re-entered review needs the answer re-emitted before the
  next `continue`, and the stability of `review.status` depends on that file existing at entry.
- `commit-guard stage` refuses directory arguments: expand new folders to file paths, or the commit
  silently omits them (this bit twice — `modules/inbox/` and `commands/message/`), and a broken commit
  reaches the branch. Verify with `git show --stat` after every driver commit.
- One gate run reported eight 20 s timeouts with 120–630 s wall times purely from machine load; all 105
  tests passed in isolation and the next idle run was clean. Treat absurd wall times as load, not code.
- Review as a separate actor pays: 13 real defects across four tasks, three of them invisible to the
  tests that shipped with the change (a dead resolution branch, a tautological test, an unbounded
  refetch loop).

## 2026-10-22 — G75 (tasks 1279, 1280, 1281)

### Renewal / process identity (1279)
- A worktree's shell reports its cwd physically (`/private/var/...`) while a test's `mkdtemp` path is
  the symlinked form (`/var/...`). Any claim keyed on a caller-supplied cwd therefore fences the
  *same* process out of its own lease when the caller is a detached child. Fix: key project claims on
  `normalizeProjectPath(cwd)` (`FleetGuestService.projectPath`), and `realpath` fixtures that assert
  claim rows. Symptom to recognize: the detached worker exits in <1s with `fence-lost`.
- `ps -o lstart=` is a stable birth time; `etime` is a duration that drifts between two reads of the
  same live pid. PID-reuse detection must compare the birth time, never the pid alone.
- `ps -o comm=` is the LAST column and may contain spaces, while `lstart` is exactly five tokens.
  Parse positionally from the left (ppid, 5 timestamp tokens, rest = executable); parsing from the
  right silently mis-slices an executable whose path has spaces.
- A transient ledger error (`SQLITE_BUSY`) must not end a renewal loop: skip the tick and let the
  next one re-check identity, record and fence. A renewer that dies on one locked write is worthless.
- `bun test` runs with a file-backed DB per `main()` call: a detached child reaches the same lease
  rows only if the test uses a file-backed `dbUrl`. In-memory looks like an immediate fence loss.
- Commit-msg hooks in a fresh git worktree fail with proto's "untrusted plugin" because trust is keyed
  by absolute path. Prefixing `PATH=~/.proto/bin:$PATH` lets the real `cog` binary satisfy the hook —
  do not reach for `--no-verify`.

### Host capability probing (1280)
- Truncating a `--help` capture before classification turns a hook-capable host into `pull-only`.
  Classify on the FULL text; record only the one matched line as evidence.
- Wake-channel precedence is specificity, not wording: a host exposing an App Server endpoint outranks
  one that merely has a flag with "hook" in its name (Codex advertises
  `--dangerously-bypass-hook-trust` while its channel is the app server).
- Evidence lines must be the *positive* documentation of a surface, not the flag that disables it
  (`--bare Minimal mode: skip hooks` proves hooks exist, not that they can wake a guest).
- Direct `env-var-hygiene` rule: scripts and fixtures read env through `getEnvVar`/`getEnvVars`, never
  `process.env` — the rule gate fails the whole task otherwise.
- A full-gate run alongside another tree's heavy suite can blow a 20s per-test timeout on an unrelated
  file (`script-absorption PR-9 … budget from db`) and exhaust the remediation budget. Check for a
  concurrent suite before re-running, and re-run the pipeline rather than widening timeouts.

### Member binding (1281)
- Fencing one operation is not fencing the resource: the heartbeat fence stopped stale renew/claim, but
  `retire` still released the *current* owner's claim by record id. Fence the release path too —
  compare the epoch you still hold, and return early on a superseded occupancy generation.
- A capability proof that fails closed on `unknown` makes `--member` require an attested executor
  profile; that is the 0706 R5 contract, not a bug. Document it on the surface where operators meet it.
- The help-docs parity gates (`apps/cli/tests/help-doc-parity.test.ts`,
  `plugins/sp/tests/help-docs-parity.test.ts`) enumerate every live CLI flag: a new flag needs a row in
  `docs/help/` AND `docs/help2/` in the same change, or the gate fails the task.
- `spur task verdict --from-answer` requires requirement rows keyed by the BARE requirement id (`| R1 |`),
  not a descriptive label; a descriptive label reads as an unknown id plus a missing row.
- `spur task residual <wbs> review-gate` reads the `## Review` findings table: an ad-hoc `Severity`
  column makes every row undecidable and reports a blocking contract violation. Use the super-reviewer
  shape (`| # | Priority | Dimension | Finding | Location | Disposition |`) and let the dispositions
  derive the stated `Confidence`.

**Drift repaired** (6 files, all under `docs/`; no task/feature corpus touched, no missing `04` row re-added):

| Doc | Drift (code says / doc said) | Repair |
| --- | --- | --- |
| `docs/design/fleet-attached-occupants.md` | `stageEligible` set by bind-time wake probe / doc claimed probe was authoritative; `status: proposed`, "unimplemented"; no `--pin`, `--drain-timeout`, reply-body, deadline, or failure-suite facts | Handshake semantics (`fleet-guest-service.ts:640`), implemented status per §3/§4/§5 (1279/1281/1282), pin exit-2 + handshake-once, attached dispatcher reply contract + 1 h `outcome-unknown` deadline, drain bound + `drained`, task-1282 failure matrix |
| `docs/design/fleet-task-turn-execution.md` | §6 described `--perf` without the mode selector, gain verdicts or batch-2 probes | Added `--modes` lanes, `attachedComparison` thresholds (`modeGainVerdict`), cross-layer caveat, `batch2Probes` exclusion |
| `docs/design/cli-contracts.md` | `agent report`/`leave`/`join` signatures documented without `--pin`, `--drain-timeout`, `--member` (1281/1282 CLI surface) | Signature bullets + exit codes + `drained` envelope, `join --member` binding paragraph, pointer to satellite §4 |
| `docs/04_DESIGN.md` | both fleet rows labelled "proposed" / only §3+§4 implemented | Implemented labels, §5 by 1282, `--modes` lane note — pointers only, no new rows |
| `docs/03_ARCHITECTURE.md` | fleet binding paragraph stopped at 1281 | `memberAttachments` fail-closed hold, `member-busy`, attached dispatcher over ADR-145 contract, drain + `outcome-unknown` |
| `docs/00_ADR.md` | ADR-145/146 `Status: Proposed` after full implementation (1273–1283) | `Accepted (implemented 2026-10-26)`; decision text, IDs and dates untouched |

Verification: `spur rule run` 51 rules → 0 findings; `repo-wide-tests/adr-supersession` + workflow-consolidation-absence → 15 pass; help-doc parity (`apps/cli`, `plugins/sp`) → 5 pass; every relative link target in the changed docs resolves; `spur-dev link-check` OK. Not run: full `spur-check-feature` (docs-only change, biome ignores `*.md`).

Skipped: `docs/01_PRD.md`/`02_ROADMAP.md` (no G75/attached references — grep-verified, nothing to sync). Risk: flipping ADR status is a metadata correction, not an amendment — if the operator intends "Proposed" to mean "feature not yet exit-complete", revert those two lines only.

# Working learnings — wrap 1282, 1283

Batch: G75 attached occupants. Tasks captured at
`.spur/run/e9e66340-b3b0-44ad-b08c-569f1d69365b-wrapup-tasks.json` → `["1282","1283"]`.

## 2026-10-26 — 1282 (attached stage execution, human arbitration, safe detach)

### Handshake beats a bind-time probe
The written design set `stageEligible` from the binder's host wake probe
(`bun run fleet-e2e --host-probe`). E2E showed probe-less hosts bound `pull-only` and stayed
ineligible forever. Fix: keep the probe as a hint (`stageEligible = wake !== null && wake !== 'pull-only'`
at bind) and let the **first pin-matched lifecycle report** set `handshakeAt` + `stageEligible = true` —
a session that reports with the binding pin has proven it reads its inbox, which is the only liveness
fact stages need (`packages/app/src/services/fleet-guest-service.ts:640`). Lesson: a capability probe
captured once at bind time is a guess; an in-band proof from the live session is the invariant.

### Reuse the existing readiness enum instead of extending it
Readiness mapped onto `agent report working|idle|blocked` → `recordLifecycle` → `MemberLifecycleState`.
A `draining` report value was rejected: it is a new public enum value needing consent, and drain is
internal to `leave`. `draining` lives on the binding record only. Before adding an enum member, check
whether the state is observable by an existing surface and whether the new value is really a
transition-local flag.

### Fence before write, write the handshake once
`agent report` on a bound member refuses a pinless/malformed pin and a stale pin with exit 2 **before**
any lifecycle write, and `fenceMemberPin` writes `handshakeAt` only if absent (earliest kept). A late
or racing report must not move the fence timestamp or leak a lifecycle observation from a superseded
generation (`apps/cli/src/commands/agent/report.ts:55`, `fleet-guest-service.ts:621`).

### Correlated-only completion is the whole safety property
Only the inbox reply whose `inReplyTo` links the dispatch request and whose body parses as
`{requestId, attempt, ownerEpoch, occupancyGeneration, artifact?}` certifies a stage. Unlinked, foreign,
stale or unparseable replies are diagnostic events, never completion — this is exactly the "a delivered
message is not completed work" invariant, and it needs tests per rejection class (8 unit cases in
`packages/app/tests/services/attached-turn-dispatch.test.ts`).

### Attached turns have no process to time out
A human turn has no child process, so the dispatcher deadline bounds only the wait: expiry is
`outcome-unknown` (resumable), never `failure` (one hour, matching a long human turn). Do not reuse
supervised-trial semantics where "deadline passed" meant failure.

### Derive the drain bound, then expose it
`ATTACHED_DRAIN_GRACE_MS = CLAIM_TTL_MS` (30 s) reuses one claim cycle instead of a new magic number,
and `leave --drain-timeout <ms>` bounds the wait for operators and tests while the default stays the
design value. Unsettled ⇒ retire anyway, keep the turn resumable, never signal the human-owned process.

### Fail closed on the seam, and wire it for real
`StrategyContext.memberAttachments` is optional; a read error treats every occupant as un-handshook and
warns. And the seam had to be supplied by `makeFleetRuntime` — otherwise AC1/AC2 would have been true
only in tests. Any new optional strategy seam needs a production supplier in the same change.

### Retire fence protects the current owner
`retire` compares the member's `maxGeneration` and returns early when the record's generation is
superseded, so a stale binder releases neither the occupant row nor claimed messages.

### Pipeline gotcha (recurring)
Remediate re-entry clears the run's `-review-answer.txt`, so a resumed task needs a re-touch before the
review gate re-reads a verdict. Bookkeeping only, no code impact, but it costs a cycle each time.

### Test layout that paid off
App-level unit matrix for the dispatcher (rejection classes) plus a CLI-level E2E with a fixture occupant
child process driving `join → report --pin → drain` (6 cases). The E2E is what caught both design
deviations; unit tests alone would have passed the wrong design.

## 2026-10-26 — 1283 (combined supervised + attached perf receipt)

### Extend the existing receipt driver, never add a harness
`--modes <csv>` selects `supervised-cold|supervised-warm|attached-ready` inside `fleet-e2e --perf`;
absent = all, unknown name throws. The receipt schema gained `modes`, `attachedComparison`,
`batch2Probes` and an optional `attached` measurement. Reuse kept one workload digest across lanes.

### Validate the selector in every entry path
`perfModesOf` is shared by `parsePerfArgs` and the direct `runFleetE2e` entry — validating only the
parsed-args path leaves the programmatic entry unguarded.

### Never manufacture a gain
`modeGainVerdict`: missing measurement ⇒ `inconclusive`; p50 <15% or p95 <10% improvement ⇒
`convenience-only`; slower ⇒ `no-gain`; only both thresholds ⇒ `material-gain`. Thresholds are labelled
with the plan as their source because they are provisional. Splitting the under-threshold band into
`convenience-only` vs `no-gain` is stricter than the AC wording and was accepted as such.

### Say which layers a comparison pairs
The attached column measures the fleet-task lane; the warm column measures the turn fixture. A verdict
therefore compares ergonomics across layers and cannot claim a paid-model delta. The pre-existing
receipt note claiming the lanes were "never mixed" was false and was corrected in the same change —
when a comparison is cross-layer, the caveat belongs next to the number.

### Batch-2 hosts are qualification rows, not measurements
`PERF_BATCH2_AGENTS` (grok-build, antigravity-cli) feeds `batch2Probes` only, renders `unsupported` with
a reason, and is excluded from every gain computation. Keep probe records disjoint from `measured` so
exclusion is structural, not a filter someone can forget.

### Failure denominators survive the happy path
The injected-failure trial never answers, aborts at `PERF_ATTACH_FAIL_MS`, records `timed-out` **and
keeps its duration** in the completion-rate denominator.

### Scope-allowlist gotcha
`docs/reports/fleet-perf-receipt.{json,md}` brace form parses as a dead prefix in the implement scope
allowlist; name generated files individually in the task Design.

### Record deferrals instead of silently fixing or hiding them
Deferred: `--modes ""`/duplicates run zero or doubled lanes and still write an empty receipt exiting 0
(selector-owned semantics). Accepted as advisory: hardcoded `unsupported` batch-2 status cell, one
attach timestamp copied into every trial row (per-trial attach overhead not separable), and `attached`
vs `attached-ready` lane-key naming. Widening the shared measured/processes record to `Partial` was the
cheap fix for an absent lane.

## Docs wrap conventions applied (both tasks)

- New CLI flags land in `docs/design/cli-contracts.md` (signature + exit codes + JSON additions) **and**
  in the feature satellite (boundary behavior). 1282 updated `docs/help/*` only — those are covered by
  help-doc parity tests, while `docs/design/*` are not, so a stale satellite passes CI silently.
- Satellite metadata must move with content: `fleet-attached-occupants.md` still said
  `status: proposed` / "unimplemented" and `fleet-task-turn-execution.md` claimed "proposed" in the `04`
  index row long after the mechanisms shipped.
- ADR status flip for an implemented decision uses the repo convention
  `Accepted (implemented YYYY-MM-DD)`, changing no decision text, date, or ID.
- Do not re-churn `cli-contracts.md` heading anchors: the manual `<a id>` slugs and the `04` links
  already disagree, and a heading edit multiplies the mismatch.
## 2026-11-07 — batch 1317, 1318 (feature D3 / H51)

### 1317 — worker-lost reap on the read path

- **A run's status is whatever its worker last wrote.** Any "is this run dead or just slow?" check
  belongs on the *single-run read path* (`WorkflowAppService.trace(runId)`), because every follower
  (`followTrace`, `followRunLog`, the Board, `workflow progress`) already routes through it. One
  guard there beats a daemon that does not exist.
- **Reap through the existing guarded writes.** `interruptRun` (`WHERE status='running'`) and
  `finalizeStale` (`WHERE status IN ('running','pending')`) are already race-safe; a reaper that
  adds its own status arithmetic loses that for free. `clean`'s per-run body was extractable
  verbatim into one `reapRun` helper — do that instead of copying it.
- **`kill(pid, 0)` errs toward alive.** EPERM, a recycled pid and a non-numeric pid all read as
  alive, so the failure mode is "not reaped", never "green run killed". The step timeout remains
  the bound for a live-but-wedged worker.
- **A second status vocabulary is a bug factory.** `interrupted` was a legal `runs.status` but not
  a `WorkflowProgressProjection.status`, so a reaped run projects as `unknown`. Test the *DB row*
  when the vocabulary gap is out of scope; do not "fix" it by inventing a mapping.
- **The run record is a summary, not the authority.** Non-engine terminal writes (cancel, clean,
  reap) settle the row directly, so each owes one projection into `.state.json`; put that in one
  exported function and call it after the DB write, never instead of it.
- **`--follow` on an already-terminal run printed nothing.** Extract the finalized-line renderer and
  call it from both the first read and the poll loop; a follower that reaps on the first read still
  needs to say why the run ended.

### 1318 — auto batches keep going, one pinned executor

- **`--auto` and "stop for a human" are contradictory.** An unattended batch implies
  `--keep-going`; the refine-then-skip precheck pass is one extra step inside that policy, not an
  exception to it. No new flag — the attended profile keeps the stop-the-batch default.
- **Batch-level flags must be resolved once per batch.** `--agent auto` re-resolved per task is
  executor roulette: cold contexts, incomparable runs, `failed-agent` endings. Resolve from the
  first implement `result.executor` and pin it; retry exactly once, only on `failed-agent`.
- **Doc-contract tests catch cross-surface drift the prose author cannot see.** The new contract
  test passed, then the repo's own `flag-contract-parity` C2 gate failed: the `--keep-going` default
  cell said "off; on with `--auto`" while `dev-operations.md` said "halts on first failure". Fix the
  *claim shape* (a Default cell is one value; the implication goes in the description), not just the
  word the gate complained about.
- **`--worktree` + git hooks:** the fresh tree's `.prototools` is untrusted, so `cog` cannot load
  and the commit dies in `commit-msg`. `proto trust ./.prototools` in the worktree is the
  non-bypassing fix; `--no-verify` is not.

### Batch driver observations (host-inline, executor=host)

- The engine loop is honest: `spur workflow run --vars '{"executor":"host"}'` → work item →
  `spur workflow continue <run> --answer-text .spur/run/<run>/receipts/<state>.json`. The receipt
  must be a real file with `{runId, state, executor:'host', outcome:'done'}`; the run id is refused
  otherwise.
- Both tasks' `done` state failed its final `command.gate` after the task itself was complete:
  1317 because the verdict cited a test path without its workspace prefix (`tests/...` instead of
  `packages/app/tests/...`), 1318 because `## Review` had no P1–P4 table. Both are *evidence-format*
  defects, repaired through the owning surface and re-closed with the same verb — record them
  `done (run-failed-recovered)`, never re-run the pipeline to flip a run row.

I'll start by loading the doc-evolve skill and reading the wrapup task list.
Now applying the drift repairs.
Wrap complete. Seven doc files repaired, all under `docs/`; corpus untouched.

**Drift report**

| Doc | Code says | Doc said | Authority | Repair |
| --- | --- | --- | --- | --- |
| `docs/design/cli-contracts.md` (`trace`) | unique run-id prefix resolves; exact wins; ambiguous lists ≤20 ids (`workflow-inspect-ops.ts:292-300`, `run-dao.ts:145-150`, `trace.ts:502-513`) | exact full id only | T3 / §6.5 | Added the resolution contract |
| `docs/design/history-cli-contracts.md` (`analyze`) | `instant` grain emits a ±1 s widened TEXT prefilter ahead of the exact `julianday` comparison, exact-only for unparseable bounds (`selector-time-range.ts:28-79`) | `julianday` comparison only | T3 / §6.5 | Added §*Sargable time windows* |
| `docs/design/history-anatomy.md` | `anatomy-stamp --validation/--trace` are additive optional inputs | invariant 5 forbade "any new `spur history` flag" — self-contradiction | §7.2 | Scoped the invariant to report verbs/flags; recorded the helper-input exception |
| `docs/03_ARCHITECTURE.md` §32 | executor appends the `Escalating:` line to `.spur/memory/runs/<runId>.md` under `--json` (`agent-run-executor.ts:828-836`) | record described stdout/stderr frames only | §6.4 / T3 | Added the mechanism + why |
| `docs/design/workflow-observability.md` | allow-list is `agent, model, role, timeoutMs, maxTokens, maxCostUsd, invocation`; `timeoutMs` accepts numeric strings (`observability.ts:384-412`) | 4-field summary, no coercion | T3 / §6.5 | Corrected the list and the coercion rule |
| `docs/help/cmd_history.md` | `anatomy-stamp` flags include `--validation`/`--trace` | pre-1326 operand row | §7.2 stale projection | Updated row |
| `docs/help/cmd_workflow.md` | prefix resolution on `run-id` | bare "Run ID" | §7.2 stale projection | Updated argument row |

**Checked, no delta:** `docs/00_ADR.md` — ADR-079's "never validated from a modification time" remains true (`validatedAt` is a provenance receipt; validity stays digest-derived), so no ad-hoc amendment under §6.1. `docs/04_DESIGN.md` — no satellite added/moved and no indexed fact changed (T9 not triggered); no superseded row re-added.

Metadata: `03_ARCHITECTURE` → `1.78.0`, `updated_at 2026-11-10`; satellites' `updated_at`/`related` refreshed (history-cli-contracts was stale at 2026-10-09 despite carrying 1326 content).

---

# Working learnings — 2026-11-10

Source tasks: 1326 (history-anatomy daily window mis-scoping and false provenance). Captured
during wrap-up; evidence lives in the task record and `.spur/run/1326-*` artifacts.

## 2026-11-10 · 1326 — history-anatomy window selection and run provenance

### Conventions

- Stored history timestamps mix millisecond and seconds-only `…Z` precision, and a daily selector
  carries a local UTC offset. Never compare stored timestamp TEXT to a selector string; route every
  bound through the `instant` grain (`julianday(<column>) >= julianday(?)`) in
  `packages/domain/src/analytics/selector-time-range.ts`.
- One predicate seam, three planes. A time-window fix must enumerate every plane the same selector
  reaches — messages/coverage/totals, `system_events` pairings and escalations, and
  `runs.started_at` verified outcomes. The original one-seam design left two of them mis-scoped.
- Provenance describes the final invocation, never the selector. `auto` is a selection, not an
  executor; when a fallback ladder can escalate mid-run, per-action `dispatches[]` is the correct
  granularity and top-level `executor`/`model` must name the final PASS validation.
- A validation timestamp comes from the artifact that proves validation: require the last line to be
  exactly `Verdict: PASS`, then take that file's mtime. Probe time overstated validation by 48.5
  minutes in the source run.
- Derived numbers in a report carry a machine-checkable `calc:` assertion beside them. The
  deterministic structure gate rejects both contradictions and missing assertions; no second model
  gate is added.
- Add capability to the owning surface, not a new one: `anatomy-stamp` gained optional
  `--validation`/`--trace`, and the pre-change invocation keeps working when they are omitted.
- Mirror an existing contract rather than inventing one: numeric-string coercion copied from
  `command-gate`, escalation visibility reused `AgentRunLog` and the existing
  `agent.invoke.escalated` event, prefix resolution reused `RunDao.traceRowById` first.

### Errors fixed

- TEXT collation shifted every day window by the UTC offset: the shifted 2026-11-07 predicate
  returned agy 659 / claude 2,063 / codex 1,165 / pi 5,816 against a true local day of 0 / 666 / 0 /
  3,657.
- Seconds-only stored values were dropped at an inclusive upper bound. Parameter-only normalization
  cannot fix this; both sides must be parsed.
- `validatedAt` was assigned from the probe's `nowIso`, so it equalled `generatedAt` and preceded the
  real validation PASS artifact.
- The workflow passed `--executor "$agent"`, publishing the selector `auto` as provenance, and never
  read `spurVersion` from the analyze artifact.
- The structure gate checked shape and anchors but not arithmetic: `719,838,772 > 725,707,709`
  passed. It now returns `arithmetic-contradiction`, and a derived claim without its required
  assertion returns `arithmetic-evidence-missing`.
- JSON-mode runs hid the fallback ladder because the `Escalating:` write sat behind
  `if (!jsonOutput)`; the durable record now receives it at the ladder hop.
- `${vars.stepTimeoutMs}` resolves to the string `3600000`, which `projectActionMetadata` dropped,
  rendering `timeout=unbounded` while the real budget was 3,600,000 ms.
- `spur workflow trace` accepted only an exact full id while progress lines print the 8-char prefix,
  so the id an operator was shown did not work.

### Patterns

- Red-first at three layers for a shared predicate: helper SQL shape in `selector-time-range.test.ts`,
  real rows at the service seam (`history-service`, `pairings`), and DAO rows at the query seam
  (`run-dao`, `verified-outcome`).
- Sargability is part of the fix, not a follow-up. The parsed-only predicate degraded to a
  covering-index SCAN and a bounded daily analyze measured 25.7 s / 20.6 s against a 1.2 s / 0.7 s
  baseline. A one-second-widened TEXT range on the raw column, ahead of the exact comparison,
  restored `SEARCH … (ts>? AND ts<?)` at 0.49 s with byte-identical coverage. The exact predicate
  stays authoritative and the prefilter is dropped for unparseable bounds, so correctness never
  depends on the optimization.
- Hermetic regressions first per requirement group, then a single bounded live E2E as the acceptance
  receipt. The E2E was one workflow regeneration, not a second model run per requirement.
- Fail closed on a missing receipt instead of stamping a placeholder; render a stated reason
  (`not available: invocation model absent`) instead of a bare `not available`.
- Bound any prefix lookup structurally: `substr(id, 1, length(?1)) = ?1` with `LIMIT 21` (no `LIKE`
  wildcards), diagnostics capped at 20 candidate ids, and resolve once before `--follow` or
  `--follow --output` opens a record path or starts a poll loop.
- Keep the existing one-read poll invariant when adding resolution: resolve only on the exact-miss
  path so a follower's poll still costs one row read.
- Re-derive report findings from corrected artifacts instead of forcing a preferred outcome:
  comparability flipped to `comparable` because codex was absent from both corrected windows, and
  the agy import defect was re-anchored as a 1-message/zero-usage asymmetry.

### Gotchas

- SQLite TEXT ordering is not time ordering: two representations of the same instant sort apart, and
  a lexicographic predicate silently admits rows from an adjacent window.
- `julianday(<column>)` disables the index range plan. A correct-but-unplanned predicate is a
  performance regression that a correctness-only review will miss.
- Widening a prefilter is safe only because the exact comparison still filters; never let the
  widened range be the only bound.
- Do not attach UTC `DATE(ts)` daily-bucket relabeling to a selector fix — that is a separate
  schema/design change.
- `formatDuration(3_600_000)` renders `60m 0s`, not `1h 0m 0s`; assert against the real formatter.
- `ctx.output.error` is not persistence. Prove durable visibility with an `AgentRunLog.append` at the
  same ladder hop, and keep stdout JSON parseable.
- Reuse the existing `resolvePaths` 23 h/25 h DST bounds in fixtures; a fixed 24 h offset slice fails
  the DST day.
- Live model E2E runs cost roughly the source run's 27–49 minutes. Preserve partial artifacts on
  failure and do not launch a replacement run.
- Direct SQL at E2E time is the authority for coverage counts; the audit baseline is a snapshot, and
  later import drift is recorded rather than forced back.
- A task renumber has no CLI verb; changing only the filename plus canonical heading was a narrow,
  recorded exception while all spec edits stayed CLI-gated.
- "Docs updated" in a task means the satellites the implementer owned, not every surface the change
  touched. Wrap-up still found undocumented drift in the `spur workflow trace` id contract, the
  agent-run record's escalation line, and the stale `anatomy-stamp` operand row in
  `docs/help/cmd_history.md`, plus a satellite invariant that forbade the very additive flag the
  change shipped. Check the surface's owning reference and the internal consistency of the satellite,
  not only the files named in the Solution.
### 2026-11-15 — 1336 (A2A listener on `spur serve`)

- **A bearer surface must not inherit the CSRF rule.** Hono's `csrf()` rejects a POST with no
  `Content-Type` — exactly what the unmodified `a2a` CLI sends on `task cancel`. Scope the guard
  (`c.req.path.startsWith('/a2a/')`) instead of reordering the pipeline, and say why in place: a
  header token is what a cross-site simple request cannot set, so the rule protects nothing there.
- **Wire shapes: verify against a reference server, not a doc.** `a2a server --echo` (installed CLI)
  plus `curl` gave the exact card JSON, `{"task":…}` / bare-Task responses and the
  `{"error":{code,status,message,details}}` envelope in one minute; `specification/a2a.proto` in the
  a2aproject/A2A repo supplied the `google.api.http` paths (`message:send`, `tasks/{id}`,
  `tasks/{id}:cancel`). A Hono route cannot hold `:id:cancel` as two params — take the whole
  `{id}:cancel` segment and split it.
- **A gate that fails on a changed-file coverage shortfall can be pre-existing.** `packages/config/src/index.ts`
  sat at 87.5/94.77 before the change; the changed-scope coverage check then demands 90/90 for that
  file. Covering two small real behaviors (`ExecutorDisabledError`, `resolveBuilderBumpVerConfig`)
  cleared it honestly — do not lower the threshold.
- **Enabled-but-unconfigured must not look the same as disabled.** Returning early when the token
  variable was unset produced a 404 indistinguishable from "off"; mount, log the variable NAME, and
  refuse with 500 naming `server.a2a.authEnv`.
- **`FleetService.resolve` is heavier than identity.** It throws when a member pins a globally
  disabled executor; the listener only needs the address, so `memberAddresses` reads the declaration
  and shares the slug + `memberLocalId` allocator instead of duplicating either.
- **`commit-guard-stage` takes files, not directories** — a directory argument stages nothing and is
  refused as "unchanged since base". Expand the `git status --porcelain` paths.
- **Host-executor runs need a receipt file, not a sentence.** `spur workflow continue --answer-text`
  expects a receipt path (`runId`/`state`/`executor`/`outcome`) and validates `expectFiles` and owned
  sections; under `profile=auto` the approve gate can still pause, and `--answer yes` is the
  operator's approval.

## 2026-11-14 — G8 batch (1333, 1335)

### Conventions that held up

- **One dispatch ladder, two callers.** `1333` reuses the existing `FleetDispatcher` and the
  existing `fallbackReason` receipt field instead of adding a second dispatch path; the CLI and the
  workflow path share one `memberDelivery` decision (`packages/app/src/services/member-dispatch.ts:67`).
  A second implementation of the same ladder is the failure mode this avoided.
- **A `not-started` receipt is the only re-dispatch licence.** `failed` may have touched the tree and
  `outcome-unknown` may still be running, so only a definite `not-started` steps the ladder down
  (`packages/app/src/workflow/actions/agent-run.ts:507`). Both callers now agree on that.
- **Hiding a verb is a presentation change with two machine consumers.** `hidden: true` is not
  "delete": the reference table and the help matrix still document the verb, so both parity checks
  needed an explicit hidden-registration contract rather than silently dropping the row
  (`plugins/sp/tests/cli-surface-parity.test.ts:352`).

### Errors fixed, and what they cost

- **A silent re-target is worse than a refusal.** A member that resolved but could not take work fell
  through to a *role* of the same name and ran a different executor with no message. Refusing with
  the member named (`exit 2`) is the only honest behaviour — a docstring claiming it did so was not
  evidence that it did.
- **"The workflow does it" is not "the CLI does it".** The cold rung carried the member's executor in
  the CLI but not in `agent-run.ts`, so the same command meant two different targets depending on the
  surface. Copy the *substitution*, not just the branch.
- **An unbounded warm wait is a hang, not a slow path.** A live-but-stuck member blocked
  `spur agent run` past SIGINT; the bound (`DEFAULT_MEMBER_WAIT_MS`) is what makes
  `outcome-unknown` reachable at all.
- **Two "baselines" enumerate the visible CLI verb list.** `plugins/sp/tests/cli-surface-parity.test.ts`
  parses `<noun> --help`; `plugins/sp/tests/help-docs-parity.test.ts` diffs
  `docs/help/spur-cli-matrix.md` (cells, per-noun Verb count, Summary totals). Claiming "nothing to
  regenerate" without running the repo-wide suite cost a full feature gate twice.

### Gotchas

- **`spur task migrate-anchors` and `spur workflow inline *` do not exist** in 0.4.35 — ADR-140 deleted
  the inline driver and its eleven bookkeeping verbs. Drive `workflow run … {"executor":"host"}` →
  work item → `workflow continue --answer-text <receipt>` instead.
- **A `review → remediate` hop dead-ends under the incremental gate policy:** `remediate` hard-reads
  `.spur/run/<wbs>-test-gate.findings`, which only a *red full* gate writes; a `DEFERRED` token leaves
  no such file and the run terminates `failed`. Recover as a fresh run over the same tree.
- **A paused run leases the worktree** — a second certification run refuses to start until the first is
  continued or cancelled.
- **The light gate misses warnings the full gate rejects:** `bun run lint` runs
  `biome check . --error-on-warnings`, so an unused local left by a refactor passes `task gate light`
  and fails `spur-check`.
- **`changelog-confidence` (ADR-144) already fails on `main`** — a pre-existing red, not a batch
  regression; check the base tree before attributing a repo-wide failure to your change.

**Doc drift repaired — 6 files, all inside `docs/`.** Learnings artifact written to `.spur/run/516180e1-aecf-4473-973c-bd00330e8ca7-wrapup-learnings.md`.

**Repairs (constitution §7.2, projections only — the authority was already correct):**

| File | Drift | Repair |
|---|---|---|
| `docs/design/fleet-config-declaration.md:56` | "takes read-only work" — stale after the fencing amendment | conditional on the card's `urn:spur:write-fencing:v1` |
| `docs/design/a2a-member-transport.md` §3.4/§3.5/§5 | card contract, ownership and the read-only tradeoff missed the extension + `metadata.remoteBranch` | added the write-admission row, the card extension, the completion metadata, and the conditional tradeoff |
| `docs/design/data-output-contracts.md:35` | `coordination_runs` artifact refs do not mention `remoteBranch` | one clause added |
| `docs/03_ARCHITECTURE.md` §17/§17.2 | A2A (ADR-148, which narrows ADR-057) absent from the control-plane section | cross-process-tree hop paragraph + enforceable invariant #10 |
| `docs/00_ADR.md` ADR-148 | amendment undated (§6.1) and stated what but not why | dated `2026-11-15`, why added |
| frontmatter of `00`/`03`/`04`/two satellites | `version`/`updated_at` stale (§4.3) | bumped |

**Not touched, deliberately:** the absent `spur-team-mode-design.md` row in `04_DESIGN.md` (delinked by 1079 R4, `status: superseded` — re-adding it fails the supersession tripwire by design), and `docs/tasks5/1337*`.

**Verification:** `repo-wide-tests/adr-supersession.test.ts` 10/10 PASS; `apps/cli/tests/consistency.test.ts` 3/3; `scripts/commands/{command-contract,flag-contract-parity}.test.ts` 106/106; E2E receipt 9/9. **Pre-existing failure, not from this change:** `repo-wide-tests/changelog-confidence.test.ts` (CHANGELOG anchors `SummaryOutcomes.tsx`, deleted in `056e106be`) — already recorded as red on the base tree. Write scope: newly dirtied paths are only `docs/03_ARCHITECTURE.md`, `docs/design/data-output-contracts.md`, `docs/design/fleet-config-declaration.md`; learnings shape PASS.

## 2026-11-15 — 1337 (two-install A2A dispatch and conditional write fencing)

### Conventions that held up

- **One URI, one parser, both ends.** The write-fencing capability is a single constant,
  `A2A_WRITE_FENCING_EXTENSION = 'urn:spur:write-fencing:v1'`, exported from `packages/app`
  (`packages/app/src/index.ts:153-166`) and re-exported by the card builder
  (`apps/server/src/modules/a2a/projection.ts:10-19`). The receiver declares it in
  `capabilities.extensions`; the sender parses it with `a2aWriteFencingSupported`. No endpoint
  hard-codes the string, so the two installs cannot drift apart on the spelling.
- **The admission check sits at both ends of the send, not one.** `fleet-dispatch.ts` reads the
  card before it writes the prompt artifact and enqueues the request
  (`packages/app/src/workflow/fleet-dispatch.ts:208-222`); `A2aMemberTransport` reads it again
  before the actual `send` (`packages/app/src/services/a2a-member-transport.ts:449-460`). One check
  would let a direct transport call walk around the fence.
- **A refused member leaves no trace.** The card gate runs before the prompt file is written, so a
  refused mutating dispatch produces no prompt artifact and no inbox row — only an
  `unavailable` reason naming the member.
- **An unreadable card is `unavailable`, never an exception.** `dispatchToFleet` wraps the card read
  in try/catch and returns `{status:'unavailable', reason: 'member "…" A2A card: …'}`, so the
  workflow boundary keeps the receipt vocabulary instead of throwing across it.
- **Extension-free cards keep G8 behavior exactly.** `a2aMutationReason(work, writeFenced = false)`
  defaults to the old refusal, so a card without the extension is refused exactly as before the
  feature — no config key, no migration, no second behavior to remember.
- **The remote branch is recorded, never merged.** `git branch --show-current` runs on the receiver
  (`apps/server/src/modules/a2a/index.ts:122-134`); the sender stores the name in the existing run's
  artifact refs and surfaces it in the receipts. No fetch, no merge — merging stays a human
  decision, and the E2E asserts it (`no-fetch-or-merge`).
- **The answer travels on the ledger both installs already share.** A completed member writes an
  inbox reply (`inbox.reply(messageId, member.instanceId, output)`), so `GetTask` returns the
  answer as one text artifact instead of opening a second result channel.

### Errors fixed, and what they cost

- **The card was read too late to gate the work.** The refusal was computed from the work shape
  alone and the card was fetched afterwards only as a reachability probe, so a member that *did*
  fence its tree was still refused mutating work. The card is now read first and passed into
  `a2aMutationReason` (`a2a-member-transport.ts:449-460`).
- **A completed remote task had no answer.** The read-only dispatch finished with an empty output
  because a completed A2A task carried no artifact. The member now replies through the inbox, and
  the artifact text is mapped into the turn output.
- **The branch was lost on re-attach.** After a restart the transport re-read the stored run row,
  but the branch had only ever been in the in-memory result, so the re-attach path returned none.
  It is now persisted in the run's artifact refs and read back
  (`a2a-member-transport.ts:410-438`).
- **Direct inbox SQL in the new E2E harness** (review, P4). The harness reached past the owning DAO
  to read the inbox; it now uses `InboxDao.findByRequestKey`
  (`scripts/commands/a2a-two-install-e2e.ts:285-290`) and was re-verified (ownership test 3/3, E2E
  9/9). A harness that bypasses the owner hides ownership bugs from the test that is supposed to
  catch them.

### Patterns

- **Prove the cross-machine path with two real homes on one machine.** `bun run a2a-two-install-e2e`
  starts two isolated Spur homes (A declares B's card) plus a deterministic exec worker and writes
  `docs/reports/a2a-two-install-e2e-receipt.json` — 9/9 passed: `read-only-two-install`,
  `write-fencing-card`, `extension-free-refusal`, `token-mismatch`, `fenced-mutation-and-branch`,
  `fenced-workflow-stage`, `b-down`, `restart-reattach`, `no-fetch-or-merge`. Failure legs first
  (B down, B restarted, card without the extension, token mismatch) — the happy path was the last
  thing proven.
- **Failures land in the receipt vocabulary, not in exceptions.** Card unreachable → `unavailable`;
  wrong token → 401 before B writes anything; extension-free card → `not-started` with the refusal
  reason. A wrong token must be rejected before the receiver writes, or the ledger diverges.
- **One field, four surfaces.** `remoteBranch` was added to the transport result, the named-member
  result (`packages/app/src/services/member-dispatch.ts:29,204`), the workflow receipt
  (`packages/app/src/workflow/fleet-dispatch.ts:294` → `workflow/actions/agent-run.ts:507`) and the
  CLI JSON output (`apps/cli/src/commands/agent/run.ts:148`). Same field name everywhere, so a
  caller never learns two spellings for one fact.
- **No schema migration.** The branch rides the existing `coordination_runs.artifact_refs_json`, and
  the remote identity stays on the existing nullable `remote_task_id` / `remote_context_id` columns.
  A cross-install feature that needs no migration is a design win, not an accident.

### Gotchas

- **The wrapup `doc-sync` step must not re-add a deliberately delinked `04_DESIGN.md` row.**
  `docs/design/spur-team-mode-design.md` is `status: superseded` (ADR-116) and is intentionally
  absent from the index (delinked by task 1079 R4, pinned by
  `repo-wide-tests/adr-supersession.test.ts`). Re-adding the row fails the ADR-supersession
  tripwire by design — the same trap task 1136 walked into.
- **The A2A card extension is an array of objects, not a string list.** The `a2a` CLI returns
  `capabilities.extensions[].uri`; the parser matches `extension.uri === A2A_WRITE_FENCING_EXTENSION`.
  A card that "has the extension" in any other shape reads as unsupported.
- **A card capability is a promise, not a proof.** `urn:spur:write-fencing:v1` asserts that the
  remote member fences its own tree; the sender does not and cannot verify it. Keep the claim on
  the card, and keep the human in charge of merging the result.

Skipped: the pre-existing `changelog-confidence` red (already recorded for the G8 batch) and the repo-wide 1337 code diff itself — the wrap step owns doc scope only.
**Doc drift: repaired (1 residual gap this pass; 6 files already repaired by the earlier wrap run `516180e1`).** Learnings artifact written to `/Users/robin/xprojects/spur-new-run-1337-d7c0/.spur/run/7c659bf9-5d9e-4679-a461-83bf540366b0-wrapup-learnings.md`.

**This pass's edit** — `docs/design/a2a-member-transport.md` §4.3 invariant 5: the enumeration named only the named-member and workflow receipts, omitting the third public surface `spur agent run --json` → `remoteBranch` (`apps/cli/src/commands/agent/run.ts:148`). One clause added; nothing outside `docs/` touched.

**Detection** (`rg` for `server.a2a` / `read-only` / `a2a` / `remoteBranch` across `docs/`, frontmatter vs §4.1/§4.3, `spur feature show G9 --json`) found no other stale projection: `configuration-contracts.md` already carries `server.a2a.*`, the only other "read-only work" claim (`fleet-config-declaration.md:56`) was already fixed, and `04_DESIGN.md` needs no row for the superseded satellite.

**Verification:** `repo-wide-tests/adr-supersession.test.ts` 10/10 PASS (delinked `spur-team-mode-design.md` row left absent by design); `apps/cli/tests/consistency.test.ts` 3/3; `scripts/commands/{command-contract,flag-contract-parity}.test.ts` 106/106; E2E receipt 9/9. Write-scope guard: porcelain listing identical to the doc-sync entry snapshot — no newly dirtied path. Learnings shape gate: PASS.

**Not repaired (out of scope):** G9's feature record still lists 1336 `wip` / 1337 `todo` — that projection belongs to `spur feature refresh`, and `docs/features/` is outside this step's scope. Pre-existing `changelog-confidence` red untouched.

# Wrap-up capture — 2026-11-15 — task 1337

- Task list read from the normalized capture `.spur/run/7c659bf9-5d9e-4679-a461-83bf540366b0-wrapup-tasks.json` → `["1337"]` (one task: *Prove a two-install fleet dispatch over A2A*, feature G9).
- The same task was wrapped by the earlier run `516180e1-aecf-4473-973c-bd00330e8ca7`; the lessons below are re-verified against the source rather than copied, and this capture adds the doc-drift delta of the current pass.
- Scope of the doc pass: the A2A owner set (`docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/a2a-member-transport.md`, `docs/design/fleet-config-declaration.md`, `docs/design/data-output-contracts.md`, `docs/design/configuration-contracts.md`) — a focused audit, not a repository-wide sweep.

## 2026-11-15 — 1337 — Doc drift repair (constitution §7.2)

| File | Drift | Repair |
|---|---|---|
| `docs/design/a2a-member-transport.md` §4.3 invariant 5 | "The same field reaches the named-member and workflow receipts" — the third public surface (`spur agent run --json` → `remoteBranch`, `apps/cli/src/commands/agent/run.ts:148`) was unnamed | invariant now names the named-member result, the workflow receipt and the `spur agent run --json` envelope |
| `docs/design/a2a-member-transport.md` §1/§3.4/§3.5/§4.3/§5 | card contract, ownership row, completion metadata and the read-only tradeoff missed the fencing extension and `metadata.remoteBranch` | write-admission ownership row, the `urn:spur:write-fencing:v1` card extension, the completion metadata, and a conditional (not absolute) read-only tradeoff — carried over from the earlier wrap run |
| `docs/design/fleet-config-declaration.md:56` | "takes read-only work" — stale once fencing was conditional | admission is now conditional on the card's extension |
| `docs/design/data-output-contracts.md:35` | `coordination_runs` artifact refs did not mention `remoteBranch` | one clause added to the table row |
| `docs/03_ARCHITECTURE.md` §17/§17.2 | A2A (ADR-148) was absent from the control-plane section | cross-process-tree delivery paragraph + enforceable invariant #10 |
| `docs/00_ADR.md` ADR-148 | the amendment was undated (§6.1) and stated what but not why | dated `2026-11-15`, rationale added |
| frontmatter of `00`/`03`/`04` and two satellites | `version`/`updated_at` stale (§4.3) | bumped |

**Not touched, deliberately:** the absent `spur-team-mode-design.md` row in `04_DESIGN.md` (delinked by task 1079 R4, `status: superseded` — re-adding it fails the ADR-supersession tripwire by design), and `docs/tasks5/1337*` (task corpus is CLI-gated and outside the wrap write scope).

**Detection commands run (deterministic half of §7.1):** `rg` for `server.a2a` / `read-only` / `a2a` across `docs/` to find stale projections; `rg` for `remoteBranch` across the repo to map every surface that carries the new field; frontmatter read of the six touched files against §4.1/§4.3; `spur feature show G9 --json` for the feature's real lifecycle state.

**Verification:** `repo-wide-tests/adr-supersession.test.ts` 10/10 PASS (the pin that must stay green); `apps/cli/tests/consistency.test.ts` 3/3; `scripts/commands/{command-contract,flag-contract-parity}.test.ts` 106/106; E2E receipt `docs/reports/a2a-two-install-e2e-receipt.json` 9/9 PASS.

**Reported, not repaired (outside the write scope):** the G9 feature record's generated task table still shows 1336 `wip` and 1337 `todo` while both are `done`; that projection belongs to the feature tool (`spur feature refresh`), and `docs/features/` is outside this step's declared scope.

## 2026-11-15 — 1337 (two-install A2A dispatch and conditional write fencing)

### Conventions that held up

- **One URI, one parser, both ends.** The write-fencing capability is a single constant, `A2A_WRITE_FENCING_EXTENSION = 'urn:spur:write-fencing:v1'` (`packages/app/src/services/a2a-member-transport.ts:48`), exported from `packages/app` (`packages/app/src/index.ts:152-166`) and re-exported by the card builder (`apps/server/src/modules/a2a/projection.ts:19`). The receiver declares it in `capabilities.extensions`; the sender parses it with `a2aWriteFencingSupported` (`a2a-member-transport.ts:51-53`). No endpoint hard-codes the string, so the two installs cannot drift apart on the spelling.
- **The admission check sits at both ends of the send, not one.** `fleet-dispatch.ts` reads the card before it writes the prompt artifact and enqueues the request (`packages/app/src/workflow/fleet-dispatch.ts:211-222`); `A2aMemberTransport` reads the card again before the actual `send` (`a2a-member-transport.ts:457-458`). One check alone would let a direct transport call walk around the fence.
- **A refused member leaves no trace.** The card gate runs before the prompt file is written (`fleet-dispatch.ts:228` onward), so a refused mutating dispatch produces no prompt artifact and no inbox row — only an `unavailable` reason naming the member.
- **An unreadable card is `unavailable`, never an exception.** `dispatchToFleet` wraps the card read in try/catch and returns `{status:'unavailable', reason:'member "…" A2A card: …'}` (`fleet-dispatch.ts:214-220`), so the workflow boundary keeps the receipt vocabulary instead of throwing across it.
- **Extension-free cards keep G8 behavior exactly.** `a2aMutationReason(work, writeFenced = false)` defaults to the old refusal (`a2a-member-transport.ts:64-65`), so a card without the extension is refused exactly as before the feature — no config key, no migration, no second behavior to remember.
- **The remote branch is recorded, never merged.** `git branch --show-current` runs on the receiver with a 5s timeout and `rejectOnError: false`, and only on a completed task (`apps/server/src/modules/a2a/index.ts:122-136,162-168`); the sender stores the name in the existing run's artifact refs and surfaces it in the receipts. No fetch, no merge — merging stays a human decision, and the E2E asserts it (`no-fetch-or-merge`: `FETCH_HEAD=false`).
- **The answer travels on the ledger both installs already share.** A completed member writes an inbox reply (`a2a-member-transport.ts:531`), so `GetTask` returns the answer as one text artifact instead of opening a second result channel.

### Errors fixed, and what they cost

- **The card was read too late to gate the work.** The refusal was computed from the work shape alone (`a2aMutationReason(work)`), and the card was fetched afterwards only as a reachability probe, so a member that *did* fence its tree was still refused mutating work. The card is now read first and passed into `a2aMutationReason(work, writeFenced)`.
- **A completed remote task had no answer.** The read-only dispatch finished with an empty output because a completed A2A task carried no artifact text. The member now replies through the inbox, and the artifact text is mapped into the turn output (`a2a-member-transport.ts:270,531`).
- **The branch was lost on re-attach.** After a restart the transport re-read the stored run row, but the branch had only ever been in the in-memory result, so the re-attach path returned none. It is now persisted in the run's artifact refs and read back (`a2a-member-transport.ts:425-438`); the E2E leg `restart-reattach` shows `remoteBranch=sp/remote-e2e` with `sends=1`.
- **Direct inbox SQL in the new E2E harness** (review, P4). The harness reached past the owning DAO to read the inbox; it now uses `InboxDao.findByRequestKey` (`scripts/commands/a2a-two-install-e2e.ts:325`) and was re-verified (E2E 9/9 PASS). A harness that bypasses the owner hides ownership bugs from the test that is supposed to catch them.

### Patterns

- **Prove the cross-machine path with two real homes on one machine.** `bun run a2a-two-install-e2e` starts two isolated Spur homes (A declares B's card) plus a deterministic exec worker and writes `docs/reports/a2a-two-install-e2e-receipt.json` — 9/9 passed: `read-only-two-install`, `write-fencing-card`, `extension-free-refusal`, `token-mismatch`, `fenced-mutation-and-branch`, `fenced-workflow-stage`, `b-down`, `restart-reattach`, `no-fetch-or-merge`. Failure legs first (B down, B restarted, card without the extension, token mismatch) — the happy path was the last thing proven.
- **Failures land in the receipt vocabulary, not in exceptions.** Card unreachable → `unavailable`; wrong token → 401 before B writes anything (`token-mismatch` shows `B request present=false`); extension-free card → `not-started` with the refusal reason. A wrong token must be rejected before the receiver writes, or the two ledgers diverge.
- **One field, four surfaces.** `remoteBranch` was added to the transport result, the named-member result (`packages/app/src/services/member-dispatch.ts:29,204`), the workflow receipt (`packages/app/src/workflow/fleet-dispatch.ts:301` → `packages/app/src/workflow/actions/agent-run.ts:507`) and the CLI JSON output (`apps/cli/src/commands/agent/run.ts:148`). Same field name everywhere, so a caller never learns two spellings for one fact.
- **No schema migration.** The branch rides the existing `coordination_runs.artifact_refs_json`, and the remote identity stays on the existing nullable `remote_task_id` / `remote_context_id` columns. A cross-install feature that needs no migration is a design win, not an accident.
- **Derive the branch, never transfer the diff.** The sender learns the member's branch name and stops there; moving tree contents back would make Spur the merger of a tree it cannot fence.

### Gotchas

- **The wrapup `doc-sync` step must not re-add a deliberately delinked `04_DESIGN.md` row.** `docs/design/spur-team-mode-design.md` is `status: superseded` (ADR-116) and is intentionally absent from the index (delinked by task 1079 R4, pinned by `repo-wide-tests/adr-supersession.test.ts`). Re-adding the row fails the ADR-supersession tripwire by design — the same trap task 1136 walked into.
- **The A2A card extension is an array of objects, not a string list.** The `a2a` CLI returns `capabilities.extensions[].uri`; the parser matches `extension.uri === A2A_WRITE_FENCING_EXTENSION` (`a2a-member-transport.ts:52`). A card that "has the extension" in any other shape reads as unsupported.
- **A card capability is a promise, not a proof.** `urn:spur:write-fencing:v1` asserts that the remote member fences its own tree; the sender does not and cannot verify it. Keep the claim on the card, and keep the human in charge of merging the result.
- **The feature record's generated task table is not a status source to trust by eye.** G9's record still lists 1336 `wip` and 1337 `todo` while both tasks are `done`; the projection is refreshed by the feature tool, not by the wrap step.

Skipped: the pre-existing `changelog-confidence` red (already recorded for the G8 batch, not caused by this pass) and a repository-wide doc sweep — this pass audited the A2A owner set only. The 1337 code diff itself is out of wrap scope (the doc-sync step owns doc scope only).

# Learnings — G76 batch (1341–1346), 2026-11-15

## 2026-11-15 — 1341 (lane service, admission, member cwd)

- `WorktreeLaneService` is the only orchestration code allowed to run `git worktree`; a read-only
  `worktree list` in `branch-topology` predates it and stays. Reviewers check this with a repo-wide
  grep, so a new `git worktree` call outside the service is a review finding, not a style choice.
- Every lane git call must go through `NodeProcessExecutor` with an argv array. `node:child_process`
  in `packages/app/src` fails the `no-direct-process-spawn` rule at the pre-check, before any test
  runs — port first, then write call sites as `await`.
- `certification pass` (a task whose implementation already landed) is admitted by the 0976 path:
  `requireDiff` sees zero non-corpus changes and `spur task check <wbs>` PASS certifies it. Do not
  invent a diff to satisfy the guard.

## 2026-11-15 — 1342 (integration queue)

- The queue derives its work from completion receipts minus `fleet.task.integrated` events. There is
  no queue table; a crash therefore costs nothing, but admission must read the *receipt*, not the
  worktree — a lane that vanished must still hold its dependents.
- Landings are serialized by one `'integrate'` claim on the base path. Wrapping the whole landing in
  `try/finally` (release) is what keeps a thrown rebase or persist from wedging the project.
- `persistWorktreeRuns` runs BEFORE `dispose`: a throw retains the lane, because the alternative is
  losing run rows with the worktree.

## 2026-11-15 — 1343 (thin parallel client)

- A dispatchless tick is not idleness. Counting a busy member, a full writer cap or a pending landing
  as `idle` ends a batch client while its pipelines still run; the working-hold set plus a hard
  `maxTicks` bound is the honest pair.
- Retiring operational prose: the bootstrap-budget test reads `SKILL.md ## Bootstrap reads` and sums
  bytes, while `skill-structure` resolves every relative link and pins each `WT-n` heading to exactly
  one file. Move content in one commit and run both, or the deletion surfaces as a link failure much
  later.

## 2026-11-15 — 1344 (reviewer routing)

- The role path already existed (`resolveMember` + `FRESH_SESSION_ROLES`); the missing half was the
  tree. A fleet envelope now carries `cwd`, and the member refuses a tree it cannot prove belongs to
  the project — a malformed envelope is an error, never a fallback tree.
- When a contract file gains a required field, the *existing* fakes that construct the old shape are
  the first failures: run the neighbouring suites (`fleet-dispatch`, `agent-run-admission`) before
  claiming the change is green.

## 2026-11-15 — 1345 (remote branches)

- A remote writer's branch is `<remote>/<branch>`; fetch it into `sp/remote-<wbs>-<attempt>` and land
  it through the same queue. A failed fetch is `not-started` for INTEGRATION and must never replay the
  remote turn (ADR-126 A4).
- A fetched ref is Spur's own: delete it with the lane after a landing, because `dispose` only knows
  the local attempt name.

## 2026-11-15 — 1346 (perf lane)

- Measure orchestration with real lanes and the real queue, and state the fixture's simulated windows
  in the receipt. A 400 ms window makes git and gate overhead dominate (ratio 0.62, MISS); the same
  fixture at 2 s lands 0.544. Publishing the window size is what keeps the claim honest.
- Landings overlapping member work is the difference between measuring throughput and measuring a
  wave loop: chain them instead of landing only between waves.

## 2026-11-16 — A81 (1347, 1348, 1349, 1350)

### 1347 — DESIGN.md module-shell contract + composer routing

- **Renaming a DESIGN.md section breaks deep links that no test owns.** Historical task files cite
  `DESIGN.md#product-ui--downstream-board-modules-proposed`; keep an `<a id="…">` alias at the old
  anchor and repoint the one live satellite link in the same commit.
- **A plugin reference must route, not summarize.** `references/board-module-ui.md` lists owners
  (DESIGN.md, downstream §6, the satellite) plus an explicit "restates none of them" boundary;
  `skill-structure.test.ts` R16c then proves every relative link and heading anchor resolves.
- **Doc-contract assertions are the executable evidence for a docs task.** A small `describe` block
  that pins the section headings, the surviving frame rules and the SKILL.md link turned a
  static-ref-only verdict (PARTIAL) into MET.

### 1348 — module-kit extraction

- **Lift markup, never re-style it.** Copying the classes verbatim and pinning the ADR-081 header and
  tab-strip class strings in a test is what makes "no visual regression" checkable without a browser.
- **`render()` queries resolve against `document.body`, not the container.** A suite with several
  `render` calls needs `afterEach(cleanup)` or the second `getByRole` throws "found multiple".
- **A generated declaration tree is build output.** When the emitter writes a committed mirror,
  biome must ignore it (`biome.json` includes list) or the format rule fails on quotes/indentation the
  compiler will always re-emit.

### 1349 — runtime facade specifier + installed types

- **`createRequire` cannot measure a TSX barrel.** The facade generator measures npm packages by
  loading them; for the kit the export list had to be frozen in `module-kit/exports.ts` and kept
  honest by an equality test against the real barrel keys.
- **A single-file `.d.ts` cannot represent a barrel that re-exports siblings and `../ui/*`.** Mirror
  the source tree instead (`apps/cli/board/kit/` ≙ `apps/web/src/components/`), and refuse any emitted
  path outside the mirror root. The published subpath, not the on-disk folder, is the contract.
- **React 19 dropped the implicit `children` prop.** `Card`/`Badge`/`Button` rendered children at
  runtime but rejected `<Badge>x</Badge>` in types; the installed-consumer typecheck is what surfaced
  it — compile a consumer outside the checkout before claiming types resolve.
- **A value `import React from 'react'` survives into emitted declarations.** Rewrite it to
  `import type React` in the emitter so the published artifact carries no runtime import.
- **Dev-script output that lives in the repo needs an owner test.** `emit-board-types.test.ts`
  compares the committed mirror against generated output, which is what makes regeneration safe.

### 1350 — starter template + browser proof + docs

- **A template's Vite externals must be read from the installed manifest.** Walking up from the
  project (and from `vite`) to `node_modules/@gobing-ai/spur/web/board-runtime.json` keeps the
  external list equal to the host's promise instead of a hand-typed copy.
- **That file only exists after `bundle-web`.** A fresh worktree has no `apps/cli/web`, so a template
  build fails until the board distribution is packed into the package (or a packed tarball is
  installed) — the heavy proof packs the CLI so the fixture sees a real install.
- **Measure host-styling parity numerically.** Reading the same computed properties (border, padding,
  font, tab background) from the module's shell and from a built-in shell per theme, then asserting a
  cross-theme difference, proves both parity and token resolution in one pass.
- **Publish the proof as an artifact.** Four screenshots plus `report.json` under
  `docs/reports/artifacts/` make the browser claim repeatable; the directory is excluded from biome
  because the test writes it.

### Cross-cutting (pipeline behaviour worth remembering)

- **AC evidence type decides the verdict.** A behavior-bearing AC row with `static-ref` evidence is
  downgraded MET→PARTIAL, which routes the run to `remediate`; with a `--defer-gate` pipeline that
  state has no gate findings file and the run ends `failed`. Give docs ACs a `test`/`command` row
  (a real contract test) rather than a citation.
- **Host-executor resume is receipt-driven.** `spur workflow continue <run> --answer-text` expects a
  receipt path (`.spur/run/<runId>/receipts/<state>.json`, `outcome: done`), not prose; the guard
  refuses a malformed or missing receipt before mutating anything.


## 2026-11-17 — feature K4 batch (one-port gateway, runall-k4-3fa3)

- **Inspect the pipeline's own `wrapup-pipeline` var contract before chaining `--wrap`.** `--wrap`
  resolves through `spur task wrapup resolve`, which needs `vars.__runId`; a host-executor run does not
  seed it, so `task wrapup resolve` refuses with `__runId is empty` and the hop lands `skipped`/`failed`.
  `--vars '{"tasks":"…"}'` does not help. Evidence: runs 27d9f7d9… (resolved `[]`), 6ee1af69…, 84603b12…,
  674b6a2b… on this batch.
- **A batch worktree must not touch dependency manifests.** Adding a `workspace:*` devDependency to
  `apps/web/package.json` (for a browser E2E) resolves fine through root hoisting without it, and the
  manifest change flipped `docs/reports/1311-migration-ownership.json`'s reproducibility to `no-go`
  ("An upstream package manifest changed") in `packages/domain/tests/dao/migration-ownership.test.ts`.
  Prefer the smaller manifest diff; verify `tsc` + the E2E still resolve.
- **Probe `localhost`, not `127.0.0.1`, for anything that binds `server.host`.** Bun resolves
  `localhost` to `::1` on macOS, so an IPv4-only health probe reported a healthy launchd-managed gateway
  as down (caught by the 1362 manual proof). Same class as the pre-existing IPv4-only `allocatePort` band
  probe, which can hand a serve a port another process holds on `::1` only.
- **`emit-board-types` only mirrors declarations under `apps/web/src/components`.** A module-kit export
  whose implementation lives in `src/lib` breaks `bun run build:bundle`; keep such implementations under
  `src/components` and re-export from `lib` (1358).
# Working Learnings — Batch B9 (tasks 1370–1374), 2026-11-17

## Conventions

- **1370 — Mirror an existing gated listener end-to-end.** Adding an embedded serve endpoint copies the `server.a2a` contract wholesale: Zod section with its own `.default({ enabled: false })`, `superRefine` requiring `authEnv` when enabled (fails the config **load**, not the first request), frozen `SPUR_ENV_VARS` entries, `buildConfigFromEnv` env funnel via `parseEnvBoolean`, and a boot mapping with `authEnv ?? null`. One precedent to imitate beats five new decisions.
- **1370 — CSRF exemptions must keep the host allowlist first.** `gatewayGuard` exempts only `segments[1] === 'mcp'` (like `'a2a'`) from browser-origin checks on the argument that bearer-authenticated routes cannot be produced by a cross-site simple request; `isAllowedHost` → 421 still runs for every path. Every exemption ships with a negative-control test (`evil.test` host on `/mcp` → 421).
- **1371 — Reject, never negotiate, legacy protocol versions.** The stateless MCP adapter enforces a version floor (`MIN_MCP_PROTOCOL_VERSION = '2026-07-28'`, lexicographic `YYYY-MM-DD` compare) checked before body parse; legacy trio (`2024-11-05`/`2025-03-26`/`2025-11-25`) → 400 `PROTOCOL_VERSION_UNSUPPORTED`, non-POST → 405 + `Allow: POST`, `Mcp-Session-Id` → 400. Statelessness is an enforced invariant, not documentation.
- **1371 — Transport-only adapter behind an injected seam.** `handleMcpHttpRequest(req, registry)` parses/serializes and dispatches over an injected handler registry; the module (1372) owns handlers. Keeps the protocol layer unit-testable with no server imports.
- **1372 — Delegation is the anti-duplication invariant.** Tools (`task_show`, `task_list`, `workflow_status`, `workflow_run`, `workflow_continue`) call `@gobing-ai/spur-app` services directly — signatures verified against `task-service.ts`/`workflow-service.ts`; recorder-stub tests assert exact service-call sequences. No CLI spawn, no second workflow FSM. `spur://` resources are single-path-segment confined; unknown feature id is an error, not empty; traversal refused.
- **1373 — Transport shims stay thin and loud.** `spur mcp` forwards one POST per non-blank NDJSON line; `bearerToken` is computed unconditionally **before** URL resolution so `--url` cannot bypass unset-`authEnv` failure (exit 1, variable named, zero stdout traffic). URL resolution is side-effect-free by construction: `ProjectRegistry.peek()` (read-only snapshot), bounded 200 ms gateway probe with test seam, stat-check cwd resolution. The CLI mirrors the server constant (`MCP_PROTOCOL_VERSION` ↔ `MIN_MCP_PROTOCOL_VERSION`) with a comment naming the mirror source.

## Errors fixed / decisions worth keeping

- **1370 — Verify design target paths during refine.** Refine corrected `apps/server/src/context.ts` → `apps/server/src/server-config.ts` (`ServerBootConfig`/`serverBootstrapConfig` live there; `context.ts` only re-exports). Catching it in refine avoided a wrong-path implementation.
- **1370 — Out-of-scope gate failures are triaged, not auto-fixed.** The light gate flagged pre-existing findings in `project-gateway-html.ts` because a sibling runall commit touched the file on the branch; lines were byte-identical on `main`. Disposition: minimal in-scope remediation (two TSDoc lines + `window.fetch` comment) cleared the rules checks; the rest deferred to the owning task.
- **1370 — Split ACs honestly.** AC1's mcpModule-mount clause was owned by sibling tasks, so it was marked N/A with the dependency pointer (task file line refs), not silently claimed.
- **1373 — Rule-YAML exemptions are decisions with audits, not dodges.** `--json`-envelope exemption for `mcp.ts` (raw NDJSON stdout — envelope framing corrupts the stream) and a direct-fetch exemption (POSTing JSON-RPC lines is the command's purpose) both joined precedented exclude buckets; review re-ran the T10 `bun run corpus-check` the implementer skipped → exit 0, warnings-only buckets, no suppressions.
- **1374 — E2E env injection is sequential-safe only.** Token injected via process-global env with `afterAll` cleanup and a task-scoped var name — safe under bun test's sequential files; a future parallel in-process runner needs file-local isolation (recorded as accepted advisory).
- **1374 — E2E carries its own negative controls.** The CSRF-exemption 200-through-both-hops test is paired with a 403 negative control on an ordinary path through the same gateway handler.

## Gotchas / patterns

- **Boot-free dispatch is invisible to parity checkers.** `mcp` registers in the boot-free branch of `apps/cli/src/index.ts` with banner suppression, so `buildProgram`-walking help/parity gates (CLI-side and plugin-side) structurally cannot see it — no `docs/help/cmd_mcp.md` row is required by any gate, but flag drift on this command is unguarded until a checker covers boot-free dispatch (1373 finding 2, accepted).
- **Echo fidelity depends on the upstream.** `consoleOutput.write` appends `\n`; "echoed verbatim" holds only because our endpoint never emits trailing newlines — a trailing-newline upstream would interleave blank lines (1373 finding 3, accepted with comment).
- **E2E probe proves boot-freeness by absence.** Spawning the real CLI entry and asserting no `.spur/spur.db` is created in the cwd is the cheap, decisive check that a command is boot-free.
- **Default-off needs a live probe, not just unit tests.** 1372 verified the mount with a live default-off probe (`POST /mcp` → 404) in addition to the gating test matrix (no key/enabled:false → 404, enabled:true → 200; auth: missing 401+challenge, wrong 401, non-bearer 401, unset env var → fail-closed 500 challenge-free).
- **Runall light gates are check.reused-heavy by design.** Sibling tasks at the same git tree digest skip repeated checks; the integrated full gate is owed **once at the batch base ref** (1111 R3), not per task. Reviews scope diffs via the recorded base (`1374-base.sha`) and exclude sibling surfaces already reviewed PASS.
- **Deferral leaves must be closed somewhere.** 1372 explicitly deferred `docs/04_DESIGN.md` endpoint ownership to the wrapup — this wrapup closed it (ADR-152, satellite, index row, config rows, gateway line, CLI entry, 03 §33). Wrapups should sweep every "leaves for …" clause in the batch's task records.

## 2026-11-20 — 1418 (provider entitlement lapse)

- A provider's 4xx body reaches the classifier only as `stderr`/`stdout` text: `HTTP_STATUS_PATTERN`
  reads a code after `status`/`http`/`api error`, so a bare `400 {"error":…` prefix yields no status
  at all. A rule keyed on `statusCodes: [400]` would therefore be dead weight — and would also risk
  matching an unrelated 400. Match the vendor code + prose pair instead.
- `FAILURE_RULES.patterns` is a CONJUNCTION (`every`), not an OR list. The narrow two-pattern shape
  is the repo's precision idiom (1260 R1 / 0687); reuse it rather than adding a new matcher.
- `signal: 'resource-exhaustion'` is the only availability signal in the objective vocabulary, and it
  is the one that walks the ladder without the per-policy fallback bound. `auth` stops at stages with
  no `auth` fallback — the wrong choice for "this credential is dead, try the next rung".
- The 1323 run-scoped breaker keys on `executorUnavailabilityEvidence`, which took only
  `exitCode`/`signal`. Widening it to `stdout`/`stderr` is enough: `agent-run-executor.ts` already
  passes the full `AgentRunResult`, so the breaker gained the class with no executor-loop edit.
- Fixture hygiene: a provider error body carries the account id and request id. Mask them in the
  test fixture — the classification surface is the code + phrase, not the operator's identity.

## 2026-11-20 — 1419 (unmeasured executors)

- Silence is not headroom. `agent-usage-producer` only classified providers the source returned, so
  an executor whose provider codexbar never mentions stayed enabled and unmeasured — which is exactly
  how a lapsed volc account stayed the cheapest elected standard executor.
- An ERRORED provider counts as reported (it is already listed under `erroredProviders`); only total
  absence is "unreported". Do not re-derive provider↔executor mapping: `mapProvidersToExecutors`
  (agent slug or `model` prefix) is the one rule.
- Reuse `executorDisabled` from `executor-tier.ts`; the doctor fingerprint already trusts it.
- Informational, never an action: unreported executors get no `changes[]` row and no availability
  write. Auto-disabling on a capture gap would be worse than the disease.
- The doctor reads the snapshot, not a live capture, so the list must be PERSISTED
  (`unreported_executors`) for the footer to see it; and it must be intersected with the executors
  enabled NOW, or a since-disabled one reads as outstanding work.
- Adding a required field to `DoctorUsageInfo` breaks every `toEqual` fixture in the doctor tests —
  plain `toEqual({capturedAt, age, stale})` assertions in `agent-service.test.ts` only surface in the
  FULL suite, not the focused run. Run the repo gate before landing, not just the task gate.

## 2026-11-20 — 1420 (stamped provenance identity)

- Root cause of `not available: invocation executor absent` was a trace-projection WHITELIST
  (`TRACE_INVOCATION_FIELDS`), not a missing field on the invocation: `AgentRunExecutor` already put
  `executor`/`tier`/`role` there. When a traced value is "absent", check the projection allowlist
  before adding a new seam.
- The ladder arrives at the trace as `result.ladder` (an array of decision rows). Project only what
  the consumer needs: one bounded `a→b, b→c` scalar beats an array projection, and `omitted ≠ ''`
  keeps "no escalation" distinguishable from "escalated to nothing".
- Probe-time identity cannot know the elected executor (no dispatch has happened yet). Turn the
  placeholder into a TOKEN and substitute deterministically at stamp — the model-authored body is a
  copy of whatever it was given, so a formatting rule ("copy verbatim") plus an exact-string
  replacement is enough; never parse markdown.
- Cache-hit republish: keep the published model half verbatim, but rewrite a placeholder identity to
  `not-applicable: cache hit, no agent stage ran`. Echoing a probe placeholder as if a dispatch had
  produced it is the defect, not the missing value.
- `noUncheckedIndexedAccess` + `as const` tuples: a `readonly [string, string]` annotation keeps
  `.includes(value)` on `string` while still giving literal-free indexing. Optional interface fields
  (`model?: string`) widen `replaceAll`'s second argument — coalesce before the call.

## 2026-11-20 — batch mechanics (dev-runall --worktree --wrap)

- The worktree's commit must run the REAL hooks. `git -c core.hooksPath=.git/hooks` inside a worktree
  points at a nonexistent directory (`.git` is a file there) and silently skips lefthook. Commit
  plainly; if a commit went in without hooks, `git reset --soft HEAD~1` and recommit (hooks run on
  the common-dir hooks path).
- Main can advance while a batch runs: the WT-4 ancestry check correctly refuses the FF. The
  documented recovery is merge main INTO the branch inside the worktree, re-run the full gate on the
  merged tree, then FF main — and record the integration note on the marker.
- Inline host driving of `task-pipeline.yaml` resumes with a RECEIPT FILE, not prose:
  `.spur/run/<runId>/receipts/<state>.json` with `{runId, state, executor:'host', outcome:'done', …}`,
  passed as `--answer-text <path>`. Free text is rejected as a malformed receipt.
- The pipeline pauses at `hitl.confirm` for the approval gate even under `profile: auto`; resume with
  `--answer yes`.
- Task gate receipts are tree-hash bound: any test-fixture edit after `spur task gate light` forces a
  recheck.

Drift repaired in one file — `docs/design/decision-catalog.md` (the only write I made; the `docs/tasks5/*`, `docs/reports/*`, `apps/web/*`, `scripts/commands/*` changes were already in the tree from the A82 batch and are untouched).

| Doc | Check run | Finding | Repair |
| --- | --- | --- | --- |
| `docs/design/decision-catalog.md` §2 | `rg "@gobing-ai/ts-ai-decision@0.5.16"` vs `package.json:33` | Doc said 0.5.16 "not yet installed or imported"; installed and imported everywhere | Dropped the stale version/install claim, kept the API list |
| same §3.7 | `rg TYPESAFE` vs `packages/app/src/decision/decision-service.ts:459`, SDK `dist/index.mjs:552` | Maker contract lacked the typesafe model seam (lived only in `cli-contracts.md:1220`) | Added one bullet: env-only `TYPESAFE_API_KEY`/`TYPESAFE_DEFAULT_MODEL`, and why a catalog `model:` is wrong |
| same §5 | `rg "bump pending\|not yet released"` vs `typesafe-driver.js:47` (`state: state ?? ''`) | Claimed the parameterless-`state` fix was unreleased "until the `^0.5.23` bump" | Corrected to released/past the pin; kept date and history |
| `docs/00_ADR.md` | ADR grep, §6.1 admission test | 1436 is a bugfix restoring a contract → no ADR; all version strings are historical citations or `≥` minimums | none |
| `docs/03_ARCHITECTURE.md` | version-string grep, §27/§28 read | `≥0.5.0`/`≥0.4.57` minimums still true at 0.8.4; DecisionMaker seam statement unchanged | none |
| `docs/04_DESIGN.md` | `comm` index ↔ `docs/design/*` | Only `spur-team-mode-design.md` unindexed — `status: superseded` (ADR-116), row removed by `600dda990` | none (intentional, not re-added) |

Frontmatter `updated_at` bumped on the edited satellite only; the index pointer and its indexed facts did not change (§4.5).

# Working Learnings — 2026-11-21

## 2026-11-21 — 1436 · typesafe decision maker "Body already used"

**Conventions**

- Upstream-seam bugs get no ADR. Task 1436 restored an existing contract (`@gobing-ai/ts-ai-decision`
  0.8.4), so `docs/00_ADR.md` stayed untouched per constitution §6.1 ("Bug fixes that restore an
  existing contract need no ADR"). Adoption + configuration only; no Spur-side fetch wrapper,
  because `ts-ai-decision` `registry.ts:162` rejects duplicate maker names, so the built-in
  `typesafe` maker cannot be overridden locally.
- Every task proving a model/runtime behavior writes a repeatable artifact directory
  `docs/tasks5/artifacts/<wbs>/` (`README.md` reproduce block + one file per AC). The README's
  command sequence *is* the proof: build bundle → `bun link` → `grep -c streamBackedFetch` →
  run with a temp `DATABASE_URL` → inspect `decision_logs`.
- Model selection for a hosted maker is an SDK environment decision, never project config:
  `TYPESAFE_API_KEY` + `TYPESAFE_DEFAULT_MODEL` (`@typesafe-ai/sdk` `dist/index.mjs:552`).
  Document the variable beside the maker (`config/config.global.yaml:168`) *and* beside the
  credential from the consumer side (`docs/design/cli-contracts.md:1220`).
- Proof artifacts and temp databases: point `DATABASE_URL` at `$TMPDIR/...` so the operator's real
  decision log never collects test rows. Same discipline as the `tests/setup.ts` env scrub
  (`delete env.TYPESAFE_API_KEY`).

**Errors and fixes**

- `TypeError: Body already used` on every typesafe call. Root cause: SDK 0.7.0 `bufferResponse`
  (`dist/index.mjs:821`) drains `response.clone()` *and* takes/releases a reader on the original
  body; `parseBody` (`:1111`) then calls `res.text()` on it. On Bun 1.4.3 a body that is already
  buffered (a real fetch reply often is) stays marked used, so successes, 400s and 401s all threw —
  HTTP error typing was lost too. Fix (0.8.4) is `streamBackedFetch`: buffer the bytes, return a
  fresh stream-backed `Response`.
- Do **not** pin the served model with a catalog `model:` field. The hub forwards it to whichever
  maker runs (`packages/app/src/decision/decision-service.ts:459`), and `ts-decision-clef` treats a
  per-call `model` as its own selector (`decision-clef/src/driver.ts:224`). Verified in the
  installed driver: `client.systemOne({ state: state ?? '', questions, model })`.
- A catalog bump alone does not fix the installed CLI. The bundle is generated, so
  `bun run --filter @gobing-ai/spur build:bundle` then `(cd apps/cli && bun link)` is required;
  the pre-bump binary kept failing until rebuilt (`grep -c streamBackedFetch apps/cli/spur.js` → 2).

**Patterns**

- Buffered-vs-streamed response bodies are the fault line for SDK fetch fixtures: the upstream suite
  was all stream-backed (`tests/helpers/sdk-fetch.ts`), which is exactly why the bug shipped. Any
  fake-fetch fixture should cover `new Response(jsonString)` as well as a `ReadableStream` payload.
- Long-context protocol headers are evidence-gated, not defaulted: `TypeSafe-Danger-Zone-Long-Context`
  was declined because the largest recorded `failure-class` input was 2085 B against a 64k
  per-request limit (`ac4-input-size.txt`). Record the measurement in the Solution even when the
  answer is "no code change".

**Gotchas**

- `spur task show <wbs> --json` mangles some long lines (a heading split as `Root C` / `ause`, a
  table cell broken mid-value). Read the raw file when a paragraph or table cell looks truncated.
- When a dependency is delivered upstream, the repo's live-behavior claims decay silently:
  `docs/design/decision-catalog.md` still said the parameterless-`state` fix was "not yet released,
  so this repository keeps the behaviour until the `^0.5.23` catalog bump" long after 0.8.4 landed.
  Grep `bump pending|not yet released|not yet installed` in `docs/design/` at wrap time; the installed
  driver now maps `state ?? ''`, so the claim was false. Same doc still described the upstream pin as
  `0.5.16 … not yet installed or imported` after it was imported and used everywhere.
- `spur rule run --file docs/design/<x>.md --json` fails with "Source contains multiple documents"
  (pre-existing: it parses the file as YAML), so the sourced-claims rule cannot self-check a doc edit.
  Validate added `path:line` / URL anchors by hand and keep citations on the same line as the version.
- `docs/04_DESIGN.md` deliberately omits rows for superseded satellites. A mechanical
  index-vs-`docs/design/*` diff surfaces `spur-team-mode-design.md` as "missing"; its frontmatter says
  `status: superseded` (ADR-116) and the row was removed on purpose (commit `600dda990`). Check the
  satellite's status before re-adding a row.

Skipped: no repo-wide gate (`spur-check-feature`/`bun run check`) — docs-only change; `spur rule run` could not self-check the edited file (frontmatter YAML parse). Risk: the `dist/index.mjs:552` and `decision-service.ts:459` anchors are verified against the installed 0.8.4 artifacts, so they drift again on the next SDK bump.
**Doc drift repaired** — three satellites, `docs/` only (wrap scope clean: no non-docs path changed).

| Doc | Code says | Doc said | Repair |
| --- | --- | --- | --- |
| `docs/design/inter-agent-control-plane.md:335` | `inboxRequestsInputSchema.scope?: 'orchestrator'\|'all'`, `all` needs no bound orchestrator | `requests(orchestrator)`, orchestrator feed only | Row now names `requests(scope)` with both values and the `all` semantics |
| `docs/design/integrations-module.md` §2 | `callerBase()` honours `x-forwarded-host/-prefix/-proto`; gateway port from `SPUR_GATEWAY_PORT`; `a2a.inbound` drops `enabled: false` and outbound peers | Caller base implied `cardOrigin()` prefix headers only; no port source; no membership rule | Two bullets added/expanded; `cardUrl`-as-link gate recorded |
| `docs/design/integrations-module.md` §3 | Header renders `server v… · up …` from a tolerant `/api/health` read, `server identity unreadable` otherwise | Header described as icon + title + status chip only | Paragraph added; A2A row records the `scope: 'all'` read and the `eventName`-without-`runId` seed |
| `docs/design/run-record-contract.md:103` | `applyNavIntentToFilter()` seeds `searchQuery`/`searchScope: 'name'` from `eventName` with no `runId` | Stated only the `runId` seed | Clause appended (1437) |

Left unchanged, deliberately: `docs/00_ADR.md` (bug fixes restoring an existing contract; ADR-151's rejected serve-side `X-Forwarded-*` trust covers routing/adaptation, and this reads forwarded `proto` only for URL provenance — same narrow exception `cardOrigin()` already had, so no amendment passes §6.1), `docs/03_ARCHITECTURE.md` (no topology/ownership change; `rg` over inbox/forwarded/uptime found no stale mechanism claim), `docs/04_DESIGN.md` (index row 111 and the `inbox` pointer §"Message routes" remain true; no re-adds), `05`/corpus untouched.

Verification: `bun test packages/app/tests/workflow/wrapup-pipeline.test.ts` — 52 pass / 0 fail; `git status --short` shows only the three `docs/design/*` files.

```text
# Working learnings — wrap-up for tasks [1437]

## 2026-11-22 · 1437 — Integrations fix handoff: finish gate, restart live server, close A82 gaps

### Symptom → root cause discipline

- A Board module that fails with one opaque message can be a **stale daemon**, not a code bug. Check
  runtime identity first: `curl http://localhost:3000/<prefix>/api/health` → `version` +
  `uptime_seconds`. Here the gateway routed `/spur-new/*` to a 5-day-old `v0.4.37` serve while
  `dist/web` was rebuilt at `v0.4.43`, and the old build rejected `prefix=mcp|a2a|auth`
  (`UNKNOWN_PREFIX`, 400), lacked `/api/integrations/{status,usage}` (404) and rejected
  `/api/inbox/requests?limit=100` (400). Every "code defect" symptom was reproducible only against the
  old process for some paths and the new tree for others.
- The macOS gateway LaunchAgent runs with `AbandonProcessGroup: true`, so a project serve survives
  gateway restarts and keeps serving an old bundle. Restart through the monorepo CLI
  (`bun apps/cli/src/index.ts projects stop|start spur-new`): `resolveSpurServeCommand()`
  (`packages/app/src/services/project-start.ts`) spawns argv1 = monorepo CLI, never the global
  `~/.bun/bin/spur`.
- When a version skew was the cause, make the skew visible instead of re-diagnosing it: read
  `/api/health` and render `server v<version> · up <uptime>` in the module header, with
  `server identity unreadable` as the fallback. That regressed nothing and turned an opaque 400 into
  evidence (1437 R6).

### React data hooks

- `Promise.all` in a hook surfaces only the **first** rejection. Four independent sub-reads of one
  module collapsed into one 400. Read each independent resource on its own effect pass and merge with
  `previous`, so a failed status read still names the server behind it and the module keeps rendering
  what did succeed.
- Preserve the server's JSON `error` field in client error text. Discarding it hid the actual prefix
  rejection for a whole debugging session.
- Deep-link seeds must apply in **both** the initial `useState` and the `navIntent` effect. Seeding
  only in the effect leaves the first fetch unfiltered: `applyNavIntentToFilter()` now sets
  `searchQuery` + `searchScope: 'name'` from `eventName` even when the intent carries no `runId`.
- Fighting `lint/correctness/useExhaustiveDependencies` with an `attempt`-only effect is a losing
  trade; reuse the existing fetch seam and accept the extra GET (accepted P4: a usage-window switch
  re-reads `/api/health` once).

### Gateway-prefixed URLs

- Every client-side URL under a gateway mount must go through `withBase()`. `inboxLink()` and
  `systemEventLink()` hard-coded `/board/...` and escaped the `/spur-new/` prefix; the live page
  looked correct only because the server tolerated the root path.
- Server-side, the caller's base is **not** `new URL(request.url).origin`: the gateway rewrites `Host`
  to the upstream loopback authority. Reconstruct from `x-forwarded-host` + `x-forwarded-prefix`, and
  take the scheme from `x-forwarded-proto` (first value; `https` only when it reads `https`, absent ⇒
  `http`). Without it, published card/MCP URLs fell back to `http://` behind a TLS-terminating proxy.
- `SpurConfig` has no `server` section — do not read `ctx.spurConfig.server`. The gateway port is
  `SPUR_ENV_VARS.gatewayPort` (`SPUR_GATEWAY_PORT`, default 3000).

### Additive contract changes on oRPC

- New optional input fields are the cheap compat move: `inboxRequestsInputSchema.scope?:
  'orchestrator' | 'all'` kept the GlobalAgentBar's default feed and gave Integrations a feed that
  includes non-orchestrator A2A tasks and outbound receipts. The `all` branch also removes the
  "no bound orchestrator ⇒ empty array" early return, so it must be gated on `scope === 'all'` and
  `messageId === undefined` to stay compatible.
- A shape that renders as "off" should also stop advertising: disabled fleet members are answered
  `404` by the A2A listener, so omit them from `a2a.inbound` and render `cardUrl` as a link only while
  `a2a.enabled`.

### Gate and flake triage

- A 30s timeout inside the full `bun run spur-check` run can be parallel-load flake. Verify with an
  isolated run (`bun test scripts/commands/fleet-e2e-turn-perf.test.ts` → 4/4 green at ~5.1s), then
  check whether the file touches the changed code at all before calling it a regression. Record the
  evidence either way; never silently retry until green.
- Root `bun run` scripts that use `--filter` fail inside the agent sandbox with
  `CouldntReadCurrentDirectory`; run workspace scripts in a subshell or outside the sandbox.
- A committed E2E receipt with `verdict: FAIL` keeps the feature in `L4.feature-receipt-failed` even
  after the code fix. Regenerate it (`bun scripts/commands/integrations-e2e.ts`) in the same run, then
  `spur feature verify <id>`.

### Verification surfaces that actually pin behavior

- Runtime identity claims belong in the heavy CDP test
  (`apps/web/tests/modules/integrations-browser.heavy.test.ts`), which asserts the served version and
  uptime on the rendered Board page — a unit test on `formatUptime` alone would not catch a header
  that never mounted.
- Tasks that declare no Acceptance Criteria close cleanly with an explicit `AC-none` row
  ("R1–Rn carry the acceptance evidence"); coverage is verdict-based, not measured, and that is
  reported rather than papered over.
- Commit shape for a handoff close: one atomic `fix(...)` commit for the behavior, then a separate
  `docs(tasks): …` commit for the record. Follow-up scope (design gaps G1–G5) went out as tasks via
  `spur task create --feature A82 --skip-ready`.

### Doc-drift routing (this wrap-up)

- T3 drift for a contract fix lands in the **satellite that names the changed symbol**, not in the
  `04` index or `03` topology. Grep the changed identifier (`inbox.requests`, `cardOrigin`,
  `/api/health`, `runId` seed) across `docs/design/` — the stale claim was one table row in
  `inter-agent-control-plane.md` and one bullet in `run-record-contract.md`.
- Bug fixes that restore an existing contract (forwarded-header provenance, a feed scope, a deep-link
  seed) need no ADR. Check the nearest ADR's *rejected alternatives* before assuming: ADR-151 rejected
  serve-side `X-Forwarded-*` trust for routing/adaptation, and this change only reads forwarded
  `proto` for URL provenance in a read-only status — same narrow exception `cardOrigin()` already had,
  so no amendment was warranted.
```

Skipped: no `test-repo-wide` doc tripwire run (the pipeline runs it next); `docs/04_DESIGN.md` index rows left as-is since their indexed facts did not change.
Wrap done. Repairs, all inside `docs/` (4 files, no task/feature corpus touched):

| File | Drift found | Repair |
| --- | --- | --- |
| `docs/design/project-gateway.md:321-341` | §8 "Switcher and CLI" still described pre-1444 behavior: per-port fallback when `basePath() === '/'`, `URL` per-port when the gateway is down, and "CLI agent server resolution keeps the internal loopback port — unchanged" (flatly wrong after 1444) | Replaced with the canonical behavior, verified against `ProjectSwitcher.tsx:44-70`, `apps/server/src/modules/health/index.ts:437-495`, `apps/cli/src/commands/agent/shared.ts:82-123` |
| `docs/00_ADR.md:6-7` | ADR-151 gained a 2026-11-23 amendment but frontmatter stayed `1.76.0` / `2026-11-20` (§4.3, §7.1) | `1.77.0`, `2026-11-23` |
| `docs/03_ARCHITECTURE.md:188-192` | Gateway paragraph described prefix/routing only — the repo-wide public-URL invariant had no `03` owner; dates stale | Added one invariant sentence (identity vs availability, loopback is private, forwarded origin preserved); `1.82.0`, `2026-11-23` |
| `docs/design/embedded-mcp-server.md:6` | Body edited 2026-11-23, date `2026-11-20` | `2026-11-23` |

Left alone deliberately: `docs/design/project-gateway.md` B13 risk-register row and the 2026-11-17 "shipped deviations" block (historical, §6.5); `docs/04_DESIGN.md` (index pointers and descriptions still hold — §4.5, and the superseded-satellite row stays absent).

Detection evidence: `rg` for `127.0.0.1:3000` / per-port claims in scope → 0 hits after repair; GitHub-rule anchor check over `00`/`03`/`04`/`docs/design/*` → 0 broken links (`planning-record-contracts.md#7-...` is valid, a false positive under a naive slugger); `bun test scripts/commands/flag-contract-parity.test.ts` 40 pass, `(cd apps/cli && bun test tests/commands/self/serve.test.ts)` 20 pass, `script-contract-check` PASS. `git status --short` shows only the four `docs/` paths.

Skipped: no ADR content change (1444's amendment already passed §6.1), no `AGENTS.md`/`01`/`02`/`05` touch, no full-repo audit — only the 1444 owners and their references. Risk: the amended `03` sentence is a judgment call about where the invariant is owned; if you prefer it to live only in ADR-151 + satellites, drop those four lines.

## 2026-11-23 — 1444 (Canonicalize all local project URLs on the gateway)

### Conventions established

- **One owner for public URL identity.** `resolveProjectGatewayUrl(entry, { host, port }, suffix)` in `packages/config/src/projects.ts` is the only place a local public URL is built. CLI, server, Integrations and A2A adapters call it; nobody re-derives `host:port`. Adding a second URL policy is the defect this task closed.
- **Identity vs availability are separate facts.** A local entry's public URL stays canonical when the gateway is down or the upstream port is dead; liveness is reported as its own field (`gateway.running`, `warning:` lines, `GET /api/projects` `running`). Never substitute an internal port to make output look reachable.
- **Boundary-only mapping.** `ProjectStartResult.url` (and any loopback diagnostic) stays internal; public URLs are derived at the CLI text/JSON, HTTP response and React boundaries.
- **Only an unregistered project may fall back** to direct `server.port`, because it has no prefix. The gateway root `/api` is never a project fallback. Same rule for MCP: `--url` → canonical `<prefix>/mcp` → `server.port` when unregistered.

### Errors fixed and their root causes

- Hard-coded `http://127.0.0.1:<gateway-port>` broke every CLI/MCP URL: the gateway binds `server.host` (`localhost` → `::1` on macOS), so IPv4 refused connection while `localhost` answered. Fix: default to `localhost`, bracket IPv6 literals, and probe the same host you print.
- `http://localhost:3000/api` treated as a project API returned 404 `Unknown prefix /api` — the gateway root is not a project route. Fix: agent resolution walks ancestors for a **local** registry entry and renders `<prefix>/api`.
- `basePath() === '/'` was read as permission to bypass the gateway. Correct reading: a direct-root Board is a *legacy entry point* that must navigate back to the canonical origin. Fix: the server returns an absolute canonical `url` for direct-root requests and a prefix-relative one when `x-forwarded-prefix` is present.
- Same-path local/remote registry entries shared React keys, loading state, `current` and start target. Fix: `projectIdentity()` = effective host + normalized path drives keys/loading, `current` is local-host scoped, and `/api/projects/start` takes additive optional `host` so the exact selected entry reaches `startRegisteredProject`.

### Patterns worth reusing

- **Freeze the seams before implementing a migration.** The refine pass named `resolveProjectGatewayUrl` and `localGatewayBase` up front, so eight requirements landed without duplicate registries or competing URL rules.
- **Precedence chains, written down.** Forwarded host+prefix(+proto) → canonical local gateway base → request origin only for unregistered/remote contexts. The same ordered sentence appears in `docs/design/{project-gateway,integrations-module,a2a-member-transport}.md`; one wording, three surfaces.
- **Additive protocol change keeps compatibility.** Optional `host` on `POST /api/projects/start` left legacy bodies working while the switcher always sends it.
- **Prove with the real thing, simulate only the outage.** Real browser cold start plus the existing gateway heavy proof for the happy path; gateway-down covered by mocked probes — the production gateway is never stopped to make a test pass.

### Gotchas

- A stopped local entry must still print/navigate its prefix route; `http://localhost:0/board` is the symptom of formatting the raw registry port instead of the canonical URL.
- Registry reads in resolution paths use `peek()`; healing/purging inside a URL lookup silently mutates operator state and hides dead ports that should still route through the gateway.
- Doc anchor slugging: GitHub keeps the double hyphen created when punctuation is removed (`reserved — ADR-020` → `reserved--adr-020`). A naive slugger reports false broken anchors — verify with GitHub rules before "repairing" a link.
- A migration commit can amend the ADR and most satellites yet leave one current-behavior section stale: `docs/design/project-gateway.md` §8 "Switcher and CLI" still claimed the CLI agent resolver "keeps the internal loopback port — unchanged" after 1444 changed it. Risk-register rows (B13) are historical and must be preserved; current-behavior sections must be replaced in place.
- Amend-then-forget metadata: ADR-151 gained a dated 2026-11-23 amendment while `00_ADR.md`, `03_ARCHITECTURE.md`, `project-gateway.md` and `embedded-mcp-server.md` kept older `updated_at` (and 00/03 an unbumped minor version). §4.3 requires the bump; §7.1 lists the date as drift.
- Editing a satellite does not obligate an `04_DESIGN.md` edit when its pointer and description still hold (§4.5) — an unchanged index needs no ceremonial touch, and a deliberately removed satellite row must not be re-added.
Wrap-up complete. Scope clean: three files changed, all under `docs/`; no task/feature corpus touched; artifact written to the run-scoped path (gitignored).

## Drift report (detection commands shown, judgment applied)

| Doc | Code says | Doc said | Authority | Repair |
|---|---|---|---|---|
| `docs/00_ADR.md:3010` | 41 built-ins (`TOOL_DESCRIPTORS.length` = 41, 25 read / 16 write) | "Five tools (`sp_task_show`, …)" | ADR-152 decision body | Editorial in place (§6.1): catalog statement + 1445; invariant (direct app delegation, no CLI spawn) unchanged. No new ADR — a dispatcher split and payload enrichment are not cross-module boundaries. v1.77.0 → 1.78.0 |
| `docs/03_ARCHITECTURE.md:1441` | `index.ts` 395 lines, composes 8 `tools-<domain>.ts` + `tools-shared.ts`; `readCorpusFacts` now in `packages/app/src/services/planning-preflight.ts`; meta headers parsed once in `protocol.ts` | directory only, "`sp_*` harness tools" | `03` owns HOW | §33 extended with current topology + telemetry invariant. v1.82.0 → 1.83.0 |
| `docs/design/integrations-module.md:23` | `toolErrorCode` → `tools-shared.ts`, `InvalidArgumentsError` → `protocol.ts` | pointer to the pre-split `index.ts` | `04` satellite | F1 "Where" corrected |
| same:24 | catalog is 41 tools | F2 enumerated the 10-tool read/write split as current | same | Kept as dated fact, added pointer to `embedded-mcp-server.md#41-built-in-catalog-by-domain` |
| same:88 | `integrationsGatewaySchema` returns optional `mcp: {enabled, auth}` | snippet omitted it | `packages/contracts/src/integrations.ts:129` | one line added |
| `docs/04_DESIGN.md` | all 4 touched satellites indexed; every `design/*.md` pointer resolves | — | index | **No edit.** `spur-team-mode-design.md` is `status: superseded` with a forwarding note; its absent row is intentional and was not re-added |
| `docs/design/{embedded-mcp-server,event-tracking,project-gateway}.md` | — | already updated in `1b24bb6f3`; verified 41 names match code exactly, 25/16 annotations match, `byTool`/`lastCall`/`mcp.call.failed` documented | — | zero findings |
| `docs/design/mcp-agent-adoption.md:40,66,67` | "ten built-ins" | dated 2026-11-20 verification records (task 1417) | §6.0 preserve evidence | not repaired |

**Verification:** `spur rule run` → 52 rules, `findings: []`; relative-link/anchor check → 0 broken across the 7 files (04's 5 anchor hits are code-fence headings my slugger can't parse, pre-existing and resolving by GitHub's rule). Biome ignores `docs/**`, so it proves nothing here. No code changed; no coverage claim.

## Learnings

## 2026-11-23 — 1445 (B92): expand the built-in sp_* MCP catalog to 41 tools

- **Verify every seam name at refine time.** Five named seams in the first draft did not exist: `PlanningPreflightService` (it is the pure `runPreflight` + `readCorpusFacts`), `FeatureService.sync` (real: `syncFeature`/`syncAllFeatures`), a `FleetService`/`SupervisorService` accessor on `ServerContext` (real: `ctx.coordination()`), a `DecisionService` accessor (real: exported `getDecisionService(config, cwd)`), and `showBranches` (real: `collectBranchTopology`). Every refine correction was a `path:line` lookup, not an opinion — do that lookup before writing requirements, not during implementation.
- **Server must not import apps.** `readCorpusFacts` lived in `apps/cli/src/commands/task/preflight.ts`; the MCP preflight tool needed it. The fix is ADR-021, not an import: move the reader down to `packages/app/src/services/planning-preflight.ts` and have the CLI re-import it, so both surfaces share one seam and the CLI's flags/output stay byte-identical.
- **Put the split threshold in the design.** The design said "if `index.ts` exceeds ~1500 lines, split handlers per domain into `tools-<domain>.ts` exporting `{ descriptors, dispatch }`". It triggered, so there was no debate: `index.ts` is now 395 lines of protocol composition, and argument readers, the annotation pair, the inline-section temp-file bridge and error classification live once in `tools-shared.ts`.
- **Name a tool for what it does.** `sp_self_exec` became `sp_self_actions` because the tool only lists/resolves and an `exec` name on a bearer-authenticated HTTP surface misleads both agents and reviewers.
- **No path-valued tool arguments.** `sp_decision_run.evidencePath` and a file-input batch plan were refused: arguments are inline values, the server reads no caller-named file. `sp_task_preflight`/`sp_decision_status` likewise do no live backend or daemon probe (a CLI-local launchctl probe cannot be imported by the server, and a caller who reached `/mcp` already proves the server is up).
- **Strictness is per-descriptor.** All 31 new descriptors declare `additionalProperties: false`; the four pre-existing ones (`sp_task_show`, `sp_workflow_status`, `sp_workflow_run`, `sp_workflow_continue`) still ignore undeclared keys — accepted as pre-existing, and the validator only enforces `string`/`boolean`/`array`, so `number`/`object` args fall through to ad-hoc readers.
- **Parity is a test, not a convention.** `MCP_BUILTIN_TOOL_NAMES` ↔ `TOOL_DESCRIPTORS` parity (*41 == 41*) is what keeps the gateway catalog, `tools/list`, and the reserved-name list from drifting, since the gateway re-advertises built-ins by construction.
- **Gate rule bit once, legitimately.** The pre-check rule refuses a direct config-facade call inside a CLI command module; the MCP bridge now takes an injected `loadProjectConfig` threaded from the composition root (`apps/cli/src/index.ts:236`).
- **Carried P3, deliberately deferred.** `writeInlineSection` interpolates the caller's section name into the temp-file path before validation (`section: "../name"` writes an arbitrary `.md`). Pre-existing on base, `*.md` only, bearer token is the boundary; the remedy is a `^[A-Za-z0-9 _-]+$` check or a constant temp filename before `mkdtempSync`.

## 2026-11-23 — 1446 (A82): MCP tool-call observability end to end

- **Emit on the JSON-RPC method, not the registry method.** `server/discover` internally calls `listTools` + `listResources`, so emitting inside `listTools` double-counts. Lifecycle events are keyed on `meta.method`; the Board's `catalog()` read passes no `meta` and therefore emits nothing.
- **Do not invent protocol headers.** `mcp-client-name` is not an MCP header; the standard client identity is `initialize.params.clientInfo.name`, which only the stdio bridge sees. The bridge caches it and forwards `X-Spur-Actor`; direct HTTP callers may set it themselves; absent stays null → `byActor` reads `unknown`.
- **Sanitize at both ends.** The actor must match `^[A-Za-z0-9._:@-]{1,64}$` and is dropped (not escaped) when it does not. The bridge originally forwarded the name after only a trim, so an interior control character made its own `fetch` throw and the session died with a misleading "cannot reach" error — fixed in-run by applying the same test client-side, with a regression test asserting no actor header for a control-character client name.
- **The gateway owns no project ledger.** Gateway refusals are recorded where the gateway's events already go (`onEvent` → JSONL) as `mcp.call.failed` with a reason *code*, never the refusal text — that text quotes the `project` selector, i.e. an argument value.
- **Aggregate and per-tool counters count different things.** The gateway's aggregate `failures` counts HTTP ≥400 only; per-tool counters count a thrown `callTool`, so a tool error returned inside a 200 envelope is still a failure. Say so, or a reader derives the wrong success rate from `calls - failures`.
- **Additive optional parameters beat signature churn.** `meta?: McpRequestMeta` on every `McpHandlerRegistry` method left existing registries and tests compiling unchanged.
- **Freeze the payload shape across parallel tasks.** 1445 added tools through the same `callTool` wrapper and 1446 enriched the payload (`origin`, `access`, `via`, `actor`) without renaming a single existing `mcp.tool.*` field, so the two could land in either order; the enrichment applies to the new tools automatically.
- **Refine corrections still matter at the payload level.** `ProtocolUsage.byActor` degrades to `unknown` only (not `system`), and `system_events.actor` is already filled from the payload `actor` by the tap — so no tap change was needed, only the payload field.
- **Board joins must not hide retired tools.** Merging per-tool counters into the main Tools table is fine, but usage rows whose tool the catalog no longer advertises have to stay visible in a retained table, or a removed tool silently disappears from observability.

## 2026-11-23 — cross-task conventions and wrap-time repairs

- **Docs-only wrap discovers file-location rot.** Splitting `apps/server/src/modules/mcp/index.ts` moved `toolErrorCode`/`InvalidArgumentsError`; the `docs/design/integrations-module.md` F1 "Where" column still pointed at `index.ts`. When a source file splits, grep the design satellites for the old path — anchors and pointers rot silently because nothing links them.
- **ADR inventories go stale faster than ADR decisions.** ADR-152's decision body enumerated "five tools"; the boundary (delegate directly to `@gobing-ai/spur-app`, no CLI spawn, no second state machine) never changed, so the count is an editorial correction in place under §6.1 — no new amendment, no numbered ADR.
- **Dated verification records are history, not drift.** `docs/design/mcp-agent-adoption.md` says clients discovered "the ten built-ins" as of 2026-11-20 (task 1417). That is preserved evidence, not a current contract claim — leave it and keep the current catalog in the owning satellite.
- **Deliberate absence.** `docs/design/spur-team-mode-design.md` is `status: superseded` with a forwarding note and is intentionally not indexed from `docs/04_DESIGN.md`. Absence is the correct state; re-adding a row would resurrect a retired composition unit.
- **Docs gate that actually bites:** `spur rule run` (52 rules, `recommended-pre-check`) plus a relative-link/anchor check on the edited files. Biome ignores `docs/**`, so `bunx biome check docs/...` proves nothing.

Not checked: no `bun run lint`/typecheck/test run (markdown-only diff, no source or corpus change); the `writeInlineSection` path P3 and the four lax legacy schemas remain open follow-ups.
## Drift report (T3/T9 for 1445+1446)

| Doc | Code says | Doc said | Authority | Repair |
|---|---|---|---|---|
| `docs/00_ADR.md:3007` | 41 built-ins, eight domains, `sp` namespace | "Five tools (`sp_task_show`, …)" | ADR-152 decision body, §6.1 | In-place editorial: count + `1445`, invariant (direct `spur-app` delegation, no CLI spawn, no second FSM) unchanged. v1.77.0 → 1.78.0. The 2026-11-17 rename amendment that lists the five names is history and stays. |
| `docs/03_ARCHITECTURE.md:1441` | `modules/mcp/` = `index.ts` (460 lines, composition) + 8 `tools-<domain>.ts` + `tools-shared.ts`; `readCorpusFacts` at `packages/app/src/services/planning-preflight.ts:66`; headers parsed once in `protocol.ts` | directory name only | `03` owns HOW (§6.4) | §33 extended with current topology + telemetry invariant, tasks `1445–1446`. v1.82.0 → 1.83.0 |
| `docs/design/integrations-module.md:24` | `toolErrorCode` → `tools-shared.ts:114`, `InvalidArgumentsError` → `protocol.ts:24` | pre-split `index.ts` | `04` satellite (§6.5) | F1 "Where" corrected |
| same:25 | 25 read / 16 write descriptors (verified by `annotations: READ_TOOL|WRITE_TOOL` counts) | 10-tool split presented as current | same | kept as dated fact + pointer to `embedded-mcp-server.md#41-built-in-catalog-by-domain` |
| same:88 | `integrationsGatewaySchema` carries optional `mcp: {enabled, auth}` (`packages/contracts/src/integrations.ts:227`) | snippet omitted it | contracts | one line added |
| `docs/04_DESIGN.md:91` | satellite now indexes a 41-tool catalog + hop/caller telemetry (T9) | "implemented by 1370–1374", no catalog fact | index (§4.5) | row description refreshed, v1.99.0 → 1.100.0, `updated_at` 2026-11-16 → 2026-11-23 |
| `docs/design/spur-team-mode-design.md` | `status: superseded`, forwarding note | no `04` row | intentional | **not re-added** |
| `docs/design/embedded-mcp-server.md`, `event-tracking.md`, `project-gateway.md` | 41 names, 25/16 annotations, `byTool`, `mcp.call.failed`, `X-Spur-Mcp-Via`/`X-Spur-Actor` | already match | — | zero findings |
| `docs/design/mcp-agent-adoption.md:40` | "the ten built-ins" | dated 2026-11-20 (task 1417) verification | §6.0 preserve evidence | not repaired |

**Verification:** `apps/cli/tests/consistency.test.ts` 3/3 pass; `apps/server/tests/modules/designs.test.ts` 4/4 pass; `git status --short` → only `docs/` from this wrap (`CHANGELOG.md`, `.spur/memory/learnings.md` were already dirty before it and were left untouched). No task/feature corpus written.

```Note: docs-only diff — no lint/typecheck/test-suite run; `writeInlineSection` P3 and four lax legacy descriptors remain open follow-ups.```

## 2026-11-23 — 1445 (B92): expand the built-in `sp_*` MCP catalog from 10 to 41 tools

- **Verify every seam name during refinement, not during implementation.** Five names in the first draft did not exist: `PlanningPreflightService` (it is the pure `runPreflight` plus `readCorpusFacts`), `FeatureService.sync` (real methods `syncFeature` / `syncAllFeatures`), a `FleetService`/`SupervisorService` accessor on `ServerContext` (real: `ctx.coordination()`), a `DecisionService` accessor (real: exported `getDecisionService(config, cwd)`), and `showBranches` (real: `collectBranchTopology`). Each refine correction was a `path:line` lookup; do that lookup while writing requirements.
- **The server must never import `apps/`.** `readCorpusFacts` lived in `apps/cli/src/commands/task/preflight.ts`; the MCP preflight tool needed it. The fix follows ADR-021 rather than an import: move the reader down to `packages/app/src/services/planning-preflight.ts:66` and have the CLI re-import it, so both surfaces share one seam and the CLI's flags and output stay byte-identical.
- **Write the split threshold into the design.** "If `index.ts` would exceed ~1500 lines, split handlers per domain into `tools-<domain>.ts` exporting `{ descriptors, dispatch }`" made the split a decision already taken. The tree now has eight domain modules plus `tools-shared.ts` (argument readers, the frozen annotation pair, the inline-section bridge, error classification), and `index.ts` is protocol composition only.
- **Name tools for what they do.** `sp_self_exec` became `sp_self_actions` because the tool only lists and resolves actions; an `exec` name on a bearer-authenticated HTTP surface misleads both agents and reviewers.
- **No path-valued tool arguments, no live probes.** `sp_decision_run.evidencePath` and a file-input batch plan were refused: arguments are inline values and the server reads no caller-named file. `sp_decision_status` reads the ledger only, and `sp_self_status` omits gateway-daemon status, because `readDaemonStatusOrNull` is a CLI-local launchctl probe and a caller who reached `/mcp` already proved the server is up.
- **Guard semantics travel with the service.** Corpus writes go through `transitionTask`/`transitionFeature` and `withServiceCode` maps `GuardDeniedError` → `GUARD_DENIED`, so an MCP guard refusal reports the same code the CLI does.
- **Parity is a test, not a convention.** `MCP_BUILTIN_TOOL_NAMES` ↔ `TOOL_DESCRIPTORS` (41 == 41) is what keeps the reserved-name list, `tools/list` and the gateway catalog from drifting, since the gateway re-advertises built-ins by construction (`apps/server/src/gateway.ts`).
- **Strictness is per-descriptor.** All 31 new descriptors declare `additionalProperties: false`; four pre-existing descriptors (`sp_task_show`, `sp_workflow_status`, `sp_workflow_run`, `sp_workflow_continue`) still ignore undeclared keys, and the validator enforces only `string`/`boolean`/`array`, so `number` (`sp_self_search.limit`) and `object` (`sp_decision_run.params`) fall through to ad-hoc readers. Accepted, not silently claimed as covered.
- **A gate rule can legitimately reshape a command module.** The pre-check rule refuses a direct config-facade call inside a CLI command module, so the MCP bridge takes an injected `loadProjectConfig` threaded from the composition root (`apps/cli/src/index.ts`).
- **Carried P3, deliberately deferred.** `writeInlineSection` interpolates the caller's section name into the temp-file path before validation, so `section: "../name"` writes an arbitrary `.md`. Pre-existing on base, `*.md` only, bearer token is the boundary; the remedy is a `^[A-Za-z0-9 _-]+$` check or a constant temp filename before `mkdtempSync`.

## 2026-11-23 — 1446 (A82): MCP tool-call observability end to end

- **Emit on the JSON-RPC method, not on the registry method.** `server/discover` calls `listTools` and `listResources` internally, so emitting inside `listTools` double-counts. Lifecycle events are keyed on `meta.method`; the Board's `catalog()` read passes no `meta` and emits nothing.
- **Do not invent protocol headers.** `mcp-client-name` is not an MCP header; the standard client identity is `initialize.params.clientInfo.name`, which only the stdio bridge sees. The bridge caches it and forwards `X-Spur-Actor`; direct HTTP callers may set it themselves; absent stays null, so `byActor` reads `unknown`.
- **Sanitize at both ends, drop rather than escape.** The actor must match `^[A-Za-z0-9._:@-]{1,64}$`. The bridge originally forwarded the client name after only a trim, so an interior control character made its own `fetch` throw and the session died with a misleading "cannot reach" error; the fix applies the same test client-side and adds a regression test asserting no actor header for a control-character name.
- **Thread transport metadata through one optional parameter.** `meta?: McpRequestMeta` on every `McpHandlerRegistry` method, built once in `handleMcpHttpRequest`, left existing registries and tests compiling unchanged — additive optional beats signature churn.
- **The gateway owns no project ledger.** Gateway refusals are recorded where gateway events already go (`onEvent` → JSONL) as `mcp.call.failed` with a reason *code*, never the refusal text: that text quotes the `project` selector, i.e. an argument value. The same rule keeps argument values, query strings and bodies out of every `GatewayEvent`.
- **Aggregate and per-tool counters count different things.** The gateway's aggregate `failures` counts HTTP ≥400 only, while per-tool counters count a thrown `callTool`, so a tool error returned inside a 200 envelope is still a failure. State the difference or a reader derives the wrong success rate from `calls - failures`.
- **Freeze the payload shape across parallel tasks.** 1445 added tools through the same `callTool` wrapper; 1446 enriched the payload (`origin`, `access`, `via`, `actor`) without renaming an existing `mcp.tool.*` field, so the two could land in either order and the enrichment covers the new tools automatically.
- **Check the reader before assuming a data gap.** `ProtocolUsage.byActor` degrades to `unknown` only (not `system`), and `system_events.actor` is already filled from the payload `actor` by the tap — the task needed the payload field, not a tap change.
- **A join must not hide retired rows.** Merging per-tool counters into the main Tools table is fine, but usage rows whose tool the catalog no longer advertises have to stay visible in a retained table, or a removed tool silently vanishes from observability.

## 2026-11-23 — cross-task conventions and wrap-time repairs

- **Doc drift follows file splits.** Splitting `apps/server/src/modules/mcp/index.ts` moved `toolErrorCode` and `InvalidArgumentsError`; `docs/design/integrations-module.md` F1 still pointed at `index.ts`. When a source file splits, grep the design satellites for the old path — pointers rot silently because nothing links them.
- **ADR inventories go stale faster than ADR decisions.** ADR-152's decision body enumerated "five tools" while the boundary (delegate directly to `@gobing-ai/spur-app`, no CLI spawn, no second state machine) never changed. That is an editorial correction in place under §6.1 — no new amendment, no new numbered ADR, no version-only churn of `updated_at` without the minor bump §4.3 requires.
- **Dated verification records are history, not drift.** `docs/design/mcp-agent-adoption.md` says clients discovered "the ten built-ins" as of 2026-11-20 (task 1417). Preserve dated evidence; keep the current catalog in the owning satellite and let the index point there.
- **Deliberate absence stays absent.** `docs/design/spur-team-mode-design.md` is `status: superseded` with a forwarding note and is intentionally unindexed from `docs/04_DESIGN.md`. Absence is the correct state; re-adding a row would resurrect a retired composition unit.
- **Refresh an index row only when the indexed fact changed (T9).** The embedded-MCP row described the satellite as the four-task 1370–1374 delivery; the satellite now owns a 41-tool catalog, hop/caller headers and tool-call telemetry, so one row was updated and `04` bumped 1.99.0 → 1.100.0 with `updated_at` 2026-11-23.
- **Cheap gates that actually bite on a docs-only wrap:** `apps/cli/tests/consistency.test.ts` (documented nouns, `--json` claims) and `apps/server/tests/modules/designs.test.ts` (design file allowlist). Biome covers `docs/**` with nothing, so a Biome run proves nothing here.
- **Historical amendment bodies are not repair targets.** ADR-152's 2026-11-17 amendment naming the five renamed tools is a record of that rename; only the current-state decision body needed the count changed.

Not checked: no `bun run lint` / typecheck / full test run (markdown-only diff, no source or corpus change); the `writeInlineSection` P3 and the four lax legacy schemas remain open follow-ups.
## 2026-11-25 — 1449 (Integrations MCP polish)

- A tolerant config load is only half a fix: `startServer` caught the error into `null` and then a
  SECOND strict `loadSpurConfig` for the fleet aborted the boot anyway, so the diagnostic was
  unreachable. Reusing the loaded value plus a message-class check (`isFleetConfigFailure`) keeps the
  0858 R4 fatal case and makes every other failure visible.
- `configSchema` defaults `server.gateway.port` to 3000, so a served port cannot be inferred from the
  config alone. Any "was it configured?" question needs an explicit provenance flag
  (`ServerBootConfig.gateway.explicit`), not a comparison against the default.
- When a host-executor work item pauses, `spur workflow continue --answer-text` takes the RECEIPT
  PATH (`.spur/run/<run>/receipts/<state>.json`), not prose; the receipt must name the run/state and
  carry `executor: "host"`, `outcome: "done"`, and every path the work item declares in
  `expectFiles` must exist first.
- The boundary rule `spur-config-loader-only-at-composition-roots` matches the literal
  `loadSpurConfig(`. A command may consume the injected `loadProjectConfig` only; a
  `?? loadSpurConfig` fallback is an accidental (and fragile) dodge, not a pattern to copy.
- `ModuleTabs` owns `id=<idPrefix>-<tabId>` and sets no `data-testid`; tests must click those tabs by
  role/name, while the wrapping components keep `data-testid` for the heavy browser suite.
- An auth policy and a credential are two facts: folding `allowUnauthenticated` into `tokenPresent`
  made "no token needed" indistinguishable from "token set" on the wire, and the Board could not
  decide whether to print an `Authorization` header.

## 2026-11-27 — 1456 (dsh shim)

- A "already shipped in the released facade" task is not fake work: `requireDiffAllowCleanCheck`
  (task 0976) admits a zero-diff implement when `task check` passes, and the honest deliverable
  becomes a `## Solution` evidence map into the release commit instead of a duplicated edit. Check
  the sibling repo's log before assuming a ts-libs change is still owed.
- ts-libs work that a Spur task tracks can land months earlier under the ts-libs task id; confirm
  ancestry (`git merge-base --is-ancestor <commit> <release-bump>`) before touching the facade.

## 2026-11-27 — 1457 (Spur wiring)

- `ps -o comm=` on a live `dsh --profile headless` process reads `node` (bun-installed JS launcher),
  so an executable-name entry in `AGENT_EXECUTABLE_NAMES` would claim every other Node agent's
  process. Prove the comm before adding an agent to the process-identity table.
- The dsh MCP shape is a `cordis.patch.yml` **array** of loader entries
  (`name: '@deepseek-ai/dsh-mcp-client'`, `config.serverName`) — not `mcp_servers:` and not a
  `mcp-manager config.servers` map. A probe matching the wrong shape reports `not-configured` for a
  configured agent.
- Adding one readiness agent breaks any test that pins the exact agent list
  (`apps/server/tests/modules/integrations/handlers.test.ts`), not just the new table.
- A shipped executor entry that must not route is `disabled: true` **and** tier-less: a tier alone
  lets the ladder dispatch to an unproven agent.

## 2026-11-27 — 1458 (dsh E2E)

- The suite preload sets `SPUR_SKIP_PROJECT_CONFIG` / `SPUR_SKIP_GLOBAL_CONFIG`; a heavy test that
  needs its own temp-project `.spur/config.yaml` must delete those two vars for the child, or the
  config silently vanishes and `--agent <executor>` degrades to the bare binary rung
  (`resolved.executor` missing — the symptom, not the cause).
- dsh's `--json` stream carries `tool_call {tool, callId, input}` / `tool_result {callId, status:
  "completed"}` / `final {reason: {kind}}`; asserting those is deterministic, asserting prose is not.
- `env-var-hygiene` fails a test on the literal `process.env` **even inside a comment** — say "the
  raw environment" instead.
- A batch that runs `--worktree` must call `spur workflow persist-out --from <worktree> --task-file …`
  before `git worktree remove`: hand-copying verdicts keeps the task evidence but loses every
  UUID-keyed run record and execution summary with the deleted tree DB.
- The invoking tree can advance while a batch runs (main gained `7082b7d44` mid-batch), so WT-4 is
  a rebase-then-FF, not a plain `--ff-only` merge; re-run the full gate after the rebase.

Wrap done.

**Doc-evolve repairs (drift-audit → §7 repair protocol)**

| Doc | Finding | Repair |
| --- | --- | --- |
| `docs/design/laned-root-test-suite.md` | 13,505 tests / 921 files / ~491 s and "137 spawning files" were estimates contradicted by the committed evidence (923 files, 13,523 tests, 519 s, 144 rows) | Measured numbers in place; §3.1/§3.2 rewritten to name the landed surface (`config/test-lanes.json` `root.subprocess[]`, `bun scripts/spur-dev.ts test-lanes [--timings\|--check]`, `repo-wide-tests/test-lanes-manifest.test.ts`); §3.3–3.5 marked *not built*; §5 records the measured `--parallel=4` falsification |
| `docs/design/heavy-suite-lanes.md` | `--profile-heavy`, the receipt fields and the `heavy[]` row contract were missing; built vs proposed unseparated | §3.1 names the flag + `.spur/run/heavy-profile.json` shape and the `sandboxed` meaning; §3.3 pins `{path, lane, shares, reason}` with the seven-share taxonomy and serial rules; §3.4 covers value drift; §3.3 marked *not built* |
| `docs/03_ARCHITECTURE.md` | none — no cross-module boundary changed (repo generator + test helper + committed manifest); §27 gate-scope statement still true | no edit |
| `docs/04_DESIGN.md` | none — both satellite rows already indexed; titles still accurate, so no re-add and no row churn | no edit |
| `docs/00_ADR.md` | none — test-lane classification fails §6.1 (no lasting boundary/invariant across modules) | no ADR |

**Verification:** `bun scripts/spur-dev.ts test-lanes --check` → "matches the tree (144 file(s))", exit 0; `bun test repo-wide-tests/test-lanes-manifest.test.ts` → 2 pass / 0 fail; `SPUR_TEST_BOARD_SEED_DIR` confirmed at `scripts/commands/run-tests.ts:107` + `apps/web/tests/test-helpers/board-build.ts:37`; `HEAVY_SHARES` matches the documented taxonomy (`packages/app/src/rules/test-lanes.ts:60-68`); relative markdown link resolves; `git status` shows **only** the two `docs/design/` files — no task/feature corpus touched.

**Out-of-scope finding (docs-only mandate):** `scripts/spur-dev.ts:21` `USAGE` omits `--profile-heavy`; the dispatcher help string is stale relative to the landed flag.

Skipped: no full `spur-check` / `spur-check-feature` run (this is a wrapup doc repair, not a code change); risk — the `USAGE` drift above is source, not docs, so it stays open.

# Working learnings — H161/H162 test-lane batch (1459, 1461, 1462)

## 2026-11-27 · 1459 — classify subprocess-heavy root test files into a lane manifest

- **Conventions**
  - Pure decision logic goes to `packages/app/src/rules/<name>.ts` (coverage-gated by the bunfig 90/90 per-file gate), the CLI-shaped generator stays thin in `scripts/commands/` — same split as `coverage-certification.ts`. A repository source generator needs no public `spur` noun (ADR-130 / `harness-surface-governance.md` §2).
  - Committed manifests preserve top-level keys they do not own (`version`/`root` kept, everything else verbatim) so a later section can be added without touching the generator again.
  - `--check` is the established drift-guard shape: exit 1, name every drifting path, write nothing.
- **Errors fixed**
  - `env-var-hygiene` was already red on `main` at `packages/app/src/agent/host-probe.ts:311-317` (a doc comment containing a literal environment-access token, introduced by `fa0a395a8`), which reds `test-pre-check` for every task's gate. Fixed in-task by rewording the comment — pre-check rules scan comments, not just code. When a base-tree blocker reds all gates, fix it in the task that hits it and disclose it in the Solution table.
- **Patterns**
  - Write the failure modes as tests first (`packages/app/tests/rules/test-lanes.test.ts`, 19 cases: aliased import, imported-but-non-spawning name, second-level indirection as a documented miss, unterminated source, escaped quotes, malformed manifest, both drift directions) — the module landed at 95% lines / 98% functions behind them.
  - Prove a drift guard by falsification: delete one manifest row, watch `--check` exit 1 naming that path and the repo-wide test fail with the same line, restore, re-run green.
- **Gotchas**
  - Bun 1.4.3 has no per-file timing reporter other than `--reporter=junit --reporter-outfile`. Per-file durations come from one profiling run aggregated by `testcase@file`, not from `--timings`.
  - Token-scanning test files for spawn calls misses helper indirection: `runCli` (`apps/cli/tests/helpers.ts:78`), `captureCliSurface`, `runSide` spawn on the caller's behalf, while 124 files import `helpers.ts` mostly for non-spawning exports — so resolve one level *by imported name*, not by "imports the helper file".
  - Measured baseline (`.spur/run/test-lanes-baseline.json`): 923 root test files, 144 subprocess-lane rows (132 direct / 12 helper), 13,523 tests, 519 s at `--parallel=2`; the 144 files hold 82.7% of recorded test time across 12.7% of the files. One child at `--parallel=4` returns 496 s but reproduces the c8d5ca0f2 contention as one 20 s timeout (`runLightGate`, temp git repo) — a ~23 s gain is not worth an intermittent timeout. This falsified the "just widen the child" hypothesis.
  - Subprocess/browser suites must be measured on an unsandboxed host; a sandboxed run misreports.

## 2026-11-27 · 1461 — profile every heavy test file and commit a heavy lane manifest

- **Conventions**
  - Extend the existing command with a flag (`test-lanes --profile-heavy`) instead of adding a second `scripts/commands` entrypoint; one manifest SSOT, one drift-guard surface (extend the existing repo-wide test rather than adding a sibling).
  - Hand-judged classification carries a `reason` citing the `path:line` that justified it; the reader validates row shape, the diff validates meaning, and illegal values are reported *by path* instead of throwing on an array index so the failure names the file.
- **Errors fixed**
  - A new flag on the `scripts/spur-dev.ts` dispatcher broke the exhaustive arg parser; commit `1ff1c9672` defaulted the flag. After adding a flag, check the dispatcher's `USAGE` string too — it still lists `test-lanes [--timings <junit.xml>] [--check]` without `--profile-heavy`.
- **Patterns**
  - Classification rules that held: `timing-sensitive` ⇒ serial; `fleet-e2e-batch-perf` and `quality-gate-lock` forced serial; `gate-lock` alone is concurrent only for a file isolating its lock dir (`SPUR_GATE_LOCK_DIR`); `operator-env` (needs operator credentials, e.g. `dsh-executor-e2e`) ⇒ serial; `browser`/`board-build`/`cli-spawn`/`sqlite` alone stay concurrent because CDP uses `--remote-debugging-port=0` with a per-launch user-data-dir and fixture servers bind port 0. Doubt resolves to serial.
  - Read pass/fail/skip from Bun's dots-reporter summary lines per child (`N pass`, `Ran N tests across M files`) rather than instrumenting tests.
- **Gotchas**
  - A receipt is evidence only when labelled: `sandboxed: true` (Chromium cannot launch) means it is not a baseline. Persist the receipt, classify statically, and record the baseline as pending instead of quoting a wrong number.
  - Profile: 20 heavy files, per-file walls sum to 286 s against a 278 s baseline (~8 s of launcher starts), one production `astro build` is 9.3 s and six files build the Board (~56 s of the baseline). The three slowest files (`quality-gate-lock` 57 s, `idea-followup-ledger-e2e` 43 s, `board-runtime-browser` 28 s) are serial, which bounds what concurrency can win.

## 2026-11-27 · 1462 — build the Board once per heavy run as a run-scoped seed

- **Conventions**
  - Reuse an existing lifecycle instead of inventing one: the launcher's per-run `registryDir` (`scripts/commands/run-tests.ts:96`, removed in `finally` at `:297-298`) is the seed's home, so a separate run id, `$TMPDIR` path and cleanup hook are all unnecessary.
  - Publish an immutable artifact with staging dir + `renameSync` under the existing lock, and do the cheap recursive copy *after* releasing the lock; callers keep owning their cleanup (`removeBoardBuild` untouched).
- **Errors fixed**
  - Seeding `testAdapterDir` builds would inject the proof adapter into every later caller and break `runtime-distribution.test.ts`; the seed path is therefore restricted to production-shaped builds only.
- **Patterns**
  - Mutating tests make shared builds unsafe: `board-base-path.heavy.test.ts:90` writes into its build dir, so callers get copies, never the seed path.
  - When the interesting logic is *when* a build happens, add a seam (`setBoardBuildForTest` + `buildImpl` indirection over `astroBuildInto`) so the four seed rules are testable without paying a 9 s real build each; keep the real-build proof as a separate unsandboxed run.
  - Prove "no proof was dropped" by comparing pass/skip totals against the prior profile: 6 board heavy files went 84.6 s summed → 50.6 s in one launcher call with the same 34 pass / 1 skip / 0 fail.

## Cross-task (2026-11-27)

- Evidence split: committed computed data goes in `config/<name>.json` (reviewable, drift-guarded); run measurements go in gitignored `.spur/run/*.json` and are cited from the task's Testing section.
- Every derived manifest ships with a repo-wide guard that runs in `test-repo-wide` (hence `spur-check-feature`, never the per-task pipeline, per ADR-119) and names the offending file.
- Doc sync for a "checker + committed config" change is T3 to the owning `docs/design/<slug>.md` satellite only: numbers measured by the task replace estimates in place, built vs not-built steps are labelled explicitly, and `updated_at` moves with the edit. No ADR (no lasting cross-module boundary), no `03`/`04` edit (mechanism and index rows unchanged), and `config/test-lanes.json` is owned by its test-suite satellite, not duplicated into `configuration-contracts.md`.
- Recurring shape for performance work here: measure the naive alternative first, keep the receipt, and park the bigger design (1460) on the measured falsification rather than shipping it.
## 2026-11-27 — 1473 (review-lane remediate hop)

- **A bunfig `[test] timeout` key does not exist.** Setting it is silently ignored (oven-sh/bun#7789,
  still an open PR). Bun's per-test default is 5000 ms, and the project's own budget
  (`--timeout 20000`) lives only in the `package.json` scripts. Real consequence: the light gate's
  `test-changed` binding (`cd <workspace> && bun test <paths>`) ran every related suite at 5 s, so two
  `quality-gate-receipt` fixtures that legitimately take ~5.0–5.2 s reddened the light tier on an
  otherwise green tree — reproducible on the untouched `main` tree.
- **`setDefaultTimeout` from a preload covers only the first test FILE.** `bun test a.test.ts` with a
  preload calling `setDefaultTimeout(20_000)` honours it; `bun test a.test.ts b.test.ts …` falls back to
  5000 ms for the later files. Do not use it as a project-wide switch.
- **The owner of the per-test budget is the repo's own scoped action binding.** `.spur/config.yaml`
  `builder.actions.test-changed` is the designed override surface ("adjust here instead of patching
  release code"); the preset default lives in `packages/app/src/services/sdlc-actions.ts`.
- **Before spending repair hops on a red gate, reproduce it on a clean baseline tree.** Both
  `qualityGateMaxFixAttempts` hops went to `retry-exhausted` chasing an environment/configuration flake
  that the baseline reproduced identically; the fix belonged to infrastructure, not the diff.
- **Editing `config/workflows/task-pipeline.yaml` during `implement` drifts the run's definition digest**,
  so `workflow continue` refuses to resume (correctly). Cancel the drifted run and launch a fresh one
  against the edited definition — do not `--force` a definition that changed.
- **`--auto` still pauses at the review approval gate.** The review tail's `hitl.confirm` carries
  `decision: {mode: evidence}`; under the host executor it surfaces to the operator and is answered with
  `spur workflow continue <run> --answer yes`.
- **A host-executor `agent.run` pause resumes on a receipt file, not free text**: write
  `.spur/run/<runId>/receipts/<state>.json` (`{runId, state, executor: host, outcome: done, files}`) and
  pass its path as `--answer-text`. Declared `expectFiles` must exist before the resume is accepted.

## 2026-11-27 — 1474 (`builder.scopeTestMap`)

- **A new key with a zod default still breaks every `BuilderConfig` literal.** `.default([])` only fires on
  parse; hand-built partials typed as `BuilderConfig` (`apps/cli/src/commands/self/init.ts`, two test
  fixtures) fail `tsc` the moment the key joins the type. Grep for `preset: 'none'` / `dependencyScope`
  literals when adding a field to a parsed config type.
- **The JSON-Schema mirror is enforced by a property-path walker**, so a Zod key without a
  `schemas/spur-config.schema.json` entry fails `apps/cli/tests/config/spur-config-schema-parity.test.ts`
  — add both in the same edit, and keep the value plain JSON (a compiled `RegExp` in config would break it).
- **`lightScope`'s `plugins/sp/**` branch `continue`s**, so any new per-file mapping must be applied before
  it or it silently skips plugin prose paths.
- **Test admission is per test path, not per workspace.** Widening `scope.workspaces` to admit a declared
  test would also drag an unrelated typecheck into the plan; `planLightChecks` already derives the
  `test:<ws>` check from each test path.
- **Fixture `exists` predicates that return `true` for everything manufacture phantom workspaces**
  (`workspaceOf` sees `<dir>/package.json`), which made an "empty workspaces" assertion fail for a reason
  that had nothing to do with the code under test.

### 2026-11-28 — D93 external jobs (1478, 1479, 1480)

**Conventions applied**

- A built-in action that needs the run row gates its registration on `getDb` alone and defaults the
  process executor (`options.processExecutor ?? new NodeProcessExecutor()`), mirroring the shell and
  `command.gate` runners. Gating on an injected executor silently unregisters the action in the CLI,
  where the composition root injects none — the failure reads `Unknown workflow action "<kind>"` at
  run time (1478, found by running the feature, not by reading it).
- Durable run metadata that must survive `RunDao.mergeMetadata` has to expect RFC 7386: `json_patch`
  DELETES a member whose patch value is `null`. Nullable record fields therefore declare
  `.default(null)` in their Zod schema and read back as explicit nulls.
- Raw SQL belongs in `packages/domain` (the `raw-sql-only-in-domain` rule). A cross-run read is a
  DAO method (`RunDao.runsWithExternalJobs`) that the app layer calls; writing the SELECT in
  `packages/app` fails `rules-pre`.
- A static Hono route that shares a segment count with a parameterized one must register first:
  `GET /api/runs/external-jobs` beats `GET /api/runs/:runId` only by registration order, and the
  test asserts the list resolves with no detail-route stub in the context.
- Every exported const needs TSDoc (`every-export-has-tsdoc`); inserting a new schema above an
  existing undocumented export makes the *old* one the violation — the rule reports the export, not
  the insertion.

**Errors fixed**

- `job.await` registered only with BOTH `getDb` and `processExecutor` → unregistered in the CLI. Fix:
  gate on `getDb`, default the executor, and pin both cases in `builtins.test.ts`.
- A test whose poll loop ran against a always-`running` downstream with `deadlineMs: null` hung the
  suite: the fake clock resolved immediately, so the microtask loop starved the `setTimeout` that
  would have aborted it. Fix: bound every always-running case with a deadline and drive the abort
  through the clock's `sleep`.
- `json_patch` stripped null members, so a stored record failed schema validation on read. Fix:
  `.default(null)` on the nullable fields plus a round-trip test.
- An AGENTS.md-style evidence gap: `static-ref` evidence does not satisfy the verdict's executable-
  evidence rule. A criterion proven by a runtime property needs `command` (a recorded run) or `test`.
- `spur workflow cancel`/`review` lane: the reviewer's `path:line` citations are extracted as
  remediation findings, so a PASS answer with citations routes to `remediate` once. Expect one
  bounded repair hop and answer it with the (empty) finding set rather than editing code that has no
  defect.

**Patterns worth reusing**

- Per-task run loop (host-inline): `workflow run task-pipeline.yaml --vars '{"wbs":…,"profile":"auto",
  "executor":"host"}'` → perform the work item → write `.spur/run/<runId>/receipts/<state>.json`
  (`outcome: done`) → `workflow continue <runId> --answer-text <receipt-path>` → repeat at each
  pause. The gate's remediation hop wants `.spur/run/<runId>-test-fix-answer.txt` as its expectFile.
- Worktree batches: a sibling worktree outside `.spur/` (Biome's VCS-root detection reports
  `Checked 0 files` inside a gitignored path), `bun install --frozen-lockfile --ignore-scripts`,
  `proto trust .prototools`, `bun run bundle:config`, then stage the invoking tree's `*-verdict.json`
  into the new tree before the first task.

### 2026-11-28 — D94 daemon-waited external jobs (1481, 1482)

**Conventions applied**

- One settle function per pause kind. A skip-enter resume treats the pausing action as complete, so
  every path that resumes must run the same settle (`settleExternalPause`), with the resumer injected:
  manual `continue --wait` passes the in-process path, the daemon passes a child process. The engine's
  ownership claim is what makes two concurrent settles resume once; the loser reports `already claimed`.
- A daemon handoff is a two-step resume: the poll handler settles the record to `succeeded`, then the
  child `continue` re-enters the same guard. That means a `succeeded` daemon record must be *settleable*
  (re-poll for outputs, which are never stored) while a `failed` one is not. Treating every terminal
  record as stale makes the daemon refuse its own success — found by the queue-driven E2E, not by the
  unit tests, which each passed on their own.
- Failure CAS belongs in the DAO (`RunDao.failPausedRun`: `WHERE status = 'paused'`), so a settle that
  lost the race cannot overwrite a live run, and the caller learns whether it performed the transition.
- A delayed queue row is not claimable until its delay elapses: a drain-time test must wait one
  interval before `processOnce()`, and `maxRetries: 1` is right for a self-re-arming chain — a
  queue-level retry would double-poll.
- New nullable record fields stay `.optional()` rather than `.default(...)`: a zod default makes the
  field required in the output type and breaks every existing record literal in tests. Normalize at the
  reader instead.

**Errors fixed**

- `svc.run(<yaml string>, …)` resolves the first argument as a workflow FILE or registered name, not raw
  YAML — write the definition to a temp file in the test.
- A fake `ProcessExecutor` whose `runStreaming` throws breaks any pipeline step containing a `shell`
  action; implement it with `Bun.spawn` when the test drives a real run.
- `json_patch`'s RFC 7386 delete-on-null bites twice: nullable record fields need reader-side
  normalization, and a "terminal record means stale" rule needs the succeeded/ failed distinction.

**Patterns worth reusing**

- Daemon poll chain: enqueue `{runId, key, pollIndex}` with `delay: intervalMs`; the handler does one
  status call, re-arms at `min(intervalMs × backoff^pollIndex, maxIntervalMs)`, and never fails the
  queue row for a job outcome.
- Pipeline review lane: an answer whose citations are `path:line` is mined for remediation anchors, so
  a first-pass PASS with citations costs exactly one bounded `remediate` hop; answer it with the (empty)
  defect list instead of editing working code.

### 2026-11-28 — D94 daemon-waited external jobs (1481, 1482)

**Conventions applied**

- One settle function per pause kind. A skip-enter resume treats the pausing action as complete, so
  every resume path must run the same settle, with the resumer injected (in-process for
  `continue --wait`, a child process for the daemon). The engine's ownership claim is what makes two
  concurrent settles resume once; the loser reports `already claimed`.
- A daemon handoff is a two-step resume: the poll handler settles the record to `succeeded`, then the
  child `continue` re-enters the same guard. A `succeeded` daemon record must therefore be settleable
  (re-poll for outputs, never stored) while a `failed` one is not. Treating every terminal record as
  stale makes the daemon refuse its own success — found by the queue-driven test, not by the unit
  tests, which each passed alone.
- The failure CAS belongs in the DAO (`RunDao.failPausedRun`: `WHERE status = 'paused'`), so a settle
  that lost the race cannot overwrite a live run, and the caller learns whether it transitioned.
- A delayed queue row is not claimable until its delay elapses: a drain-time test waits one interval,
  and `maxRetries: 1` is right for a self-re-arming chain (a queue retry would double-poll).
- New nullable metadata fields stay `.optional()` rather than `.default(...)`: a zod default makes the
  field required in the output type and breaks every existing record literal. Normalize at the reader.

**Errors fixed**

- `svc.run(<yaml string>, …)` resolves its first argument as a workflow FILE or registered name, not
  raw YAML — write the definition to a temp file in tests.
- A fake `ProcessExecutor` whose `runStreaming` throws breaks any pipeline step with a `shell` action;
  implement it with `Bun.spawn` when the test drives a real run.
- `config/test-lanes.json` must be regenerated (`bun scripts/spur-dev.ts test-lanes`) whenever a test
  starts spawning a subprocess or a new spawning test lands. The per-task gate runs only related
  tests, so this drift surfaces first at the wrap's repo-wide tripwire — run `bun run test-repo-wide`
  before the wrap, or expect one tripwire failure and a re-run.

**Patterns worth reusing**

- Daemon poll chain: enqueue `{runId, key, pollIndex}` with `delay: intervalMs`; the handler makes one
  status call, re-arms at `min(intervalMs × backoff^pollIndex, maxIntervalMs)`, and never fails the
  queue row for a job outcome.
- Pipeline review lane: an answer whose citations are `path:line` is mined for remediation anchors, so
  a first-pass PASS with citations costs exactly one bounded `remediate` hop; answer it with the
  (empty) defect list instead of editing working code.

### 2026-11-28 — D95 resource admission (1483 in ts-libs, 1484, 1485)

**Conventions applied**

- A released `@gobing-ai/ts-*` facade is fixed upstream, never worked around here: the lease primitive
  landed in ts-libs (`ResourceLeaseDao`, shipped 0.8.9) and Spur adopted it. The boundary rule
  (`ts-db-only-in-domain`, ADR-011) then decides the shape of the adoption: Spur re-exports the DAO
  from `@gobing-ai/spur-domain` and app code imports the facade, never ts-db.
- A task whose code target is another repository cannot be closed by this repo's pipeline. Record it
  with the audited bypass (`task update <wbs> done --force-done --provenance-bypass --reason ...`),
  after filling `## Testing`/`## Review` with the other repo's real gate evidence, so the bypass is
  auditable rather than a shortcut.
- `json_patch` (RFC 7386) deletes `null` members, so a newly nullable persisted field needs
  `.default(null)` in its zod schema or the record reads back unparseable. This has now bitten twice
  (D93 `provider`, D95 `jobId`).
- One SQL statement carries an invariant. `INSERT … SELECT … WHERE count < max ON CONFLICT DO NOTHING
  RETURNING *` is the whole concurrency contract; the renew-then-reclaim statements around it only
  reduce churn.

**Errors fixed**

- `packages/app` imported `@gobing-ai/ts-db` directly → `ts-db-only-in-domain` failed at
  `rules-pre`. Re-export from `@gobing-ai/spur-domain` and import that.
- `EntityDao` cannot own a table without `createdAt`/`updatedAt` (`EntityTable` constraint), and its
  inherited `list(spec)` blocks a different `list()` shape. The lease DAO extends `BaseDao` and names
  its method `listLive`.
- A downstream command reaped by its deadline reported `exited null`, which reads like a crash. Name
  the timeout: `timed out after <commandTimeoutMs>ms`.
- Heavy E2E budgets must account for bun's own startup: three concurrent CLI + fixture processes
  outran a 1 s per-call budget, and the failure surfaced as three unrelated "exited null" runs.
- A fixture shared by concurrent holders must publish its ledger atomically (temp + rename), and must
  record the observable window (`[submittedAt, settledAt]`) — admission is proven by what the
  downstream saw, never by reading the lease table.
- After adding a subprocess-spawning test, `config/test-lanes.json` must be regenerated
  (`bun scripts/spur-dev.ts test-lanes`) and then formatted (`biome check --write`); the generator and
  the formatter disagree on the `shares` array, so run both or the repo-wide gate fails.

### 2026-11-28 — D95 resource admission (1483 in ts-libs, 1484, 1485)

**Conventions applied**

- A released `@gobing-ai/ts-*` facade is fixed upstream, never worked around here: the lease primitive
  landed in ts-libs (`ResourceLeaseDao`, shipped 0.8.9) and Spur adopted it. The boundary rule
  (`ts-db-only-in-domain`, ADR-011) then decides the shape of the adoption: Spur re-exports the DAO
  from `@gobing-ai/spur-domain` and app code imports the facade, never ts-db.
- A task whose code target is another repository cannot be closed by this repo's pipeline. Record it
  with the audited bypass (`task update <wbs> done --force-done --provenance-bypass --reason ...`),
  after filling `## Testing`/`## Review` with the other repo's real gate evidence, so the bypass is
  auditable rather than a shortcut.
- `json_patch` (RFC 7386) deletes `null` members, so a newly nullable persisted field needs
  `.default(null)` in its zod schema or the record reads back unparseable. This has now bitten twice
  (D93 `provider`, D95 `jobId`).
- One SQL statement carries an invariant. `INSERT … SELECT … WHERE count < max ON CONFLICT DO NOTHING
  RETURNING *` is the whole concurrency contract; the renew-then-reclaim statements around it only
  reduce churn.

**Errors fixed**

- `packages/app` imported `@gobing-ai/ts-db` directly → `ts-db-only-in-domain` failed at
  `rules-pre`. Re-export from `@gobing-ai/spur-domain` and import that.
- `EntityDao` cannot own a table without `createdAt`/`updatedAt` (`EntityTable` constraint), and its
  inherited `list(spec)` blocks a different `list()` shape. The lease DAO extends `BaseDao` and names
  its method `listLive`.
- A downstream command reaped by its deadline reported `exited null`, which reads like a crash. Name
  the timeout: `timed out after <commandTimeoutMs>ms`.
- Heavy E2E budgets must account for bun's own startup: three concurrent CLI + fixture processes
  outran a 1 s per-call budget, and the failure surfaced as three unrelated "exited null" runs.
- A fixture shared by concurrent holders must publish its ledger atomically (temp + rename), and must
  record the observable window (`[submittedAt, settledAt]`) — admission is proven by what the
  downstream saw, never by reading the lease table.
- After adding a subprocess-spawning test, `config/test-lanes.json` must be regenerated
  (`bun scripts/spur-dev.ts test-lanes`) and then formatted (`biome check --write`); the generator and
  the formatter disagree on the `shares` array, so run both or the repo-wide gate fails.
- A new `*.heavy.test.ts` file needs a HAND-AUTHORED entry in the manifest's `heavy` section
  (`lane`, `shares`, `reason`) — the generator only fills `subprocess` lanes, and `--check` fails with
  "heavy test file missing from the manifest `heavy` section" until the entry exists.

Drift repaired (5 files, all under `docs/`, no corpus writes):

| File | Repair | Trigger |
| --- | --- | --- |
| `docs/00_ADR.md` | **ADR-157** — cross-project signals are read locally, keyed by identifier, never uploaded (trust + persistence boundary binding I622/I623/I624); version 1.79.0 | T1, §6.1 |
| `docs/03_ARCHITECTURE.md` | **§8.2 Cross-project read boundary** — new `packages/app/src/evolution/` module, three read invariants, realpath/git-root identity, identifier-only key; version 1.84.0 | §6.4 (missing mechanism) |
| `docs/04_DESIGN.md` | §0 row for the I624 satellite (`spur-team-mode-design.md` row **not** re-added — it is `status: superseded`, pinned by `repo-wide-tests/adr-supersession.test.ts` (g2)); version 1.101.0 | T9, T3 |
| `docs/design/project-switcher.md` §6 | `signals [--window-days] [--min-projects] [--json]` row in the owning `spur projects` verb table | T3 |
| `docs/design/rsi-cross-project-compounding-and-gepa.md` | Status line: §1 implemented (1497); §2–§3 proposed — `gepa-skill-optimizer.ts`, the `tier-promotion.ts` extension, `cross-project-ingest` and `rsi-loop.yaml` do not exist | §6.5 |

Verification: `bun test repo-wide-tests/adr-supersession.test.ts` 10 pass / 0 fail; `bun test apps/cli/tests/consistency.test.ts` 3 pass. Unrepaired (reported, not touched): `docs/design/planning-command-contracts.md:76` still lists `spur projects [add|remove|list|start|stop]` — pre-existing stale duplicate that omits `clean`/`refresh` too, so the single owner stays `project-switcher.md` §6.

Skipped: `docs/help/*` regeneration (no generated-help drift gate covers `projects`, and it is outside the four named surfaces); the pre-existing §8 table inventory in `03` that omits `evolution_proposals`/`decision_logs`. Risk: ADR-157 asserts the identifier-only/no-upload invariant that 1499's ingest step must honor — if 1499 changes the evidence path, the ADR needs an amendment rather than an edit.

# Working learnings

## 2026-11-29 — 1497 (I624) Cross-project failure-signature aggregator + `spur projects signals`

### Conventions that held

- Loader ownership: `projects-summary.ts` collects a live HTTP health view (`collectProjectsView`, `fetch /api/health`); it is **not** the registry loader. Registry reads come from `ProjectRegistry.list()` (`packages/app/src/services/project-registry.ts`), entries `{ name, path, host, port }`.
- Public-surface consent is a gate even when the verb lands under an existing noun. `spur projects signals` was recorded as operator-granted in the task **before** implementation; read-only keeps the blast radius at one file.
- Side-effect boundary: 1497 reads and reports. Ledger writes were deliberately left to the loop step owned by 1499, so the verb stays read-only.
- App-layer placement: the aggregator lives in `packages/app/src/evolution/`, is exported through `@gobing-ai/spur-app` (`packages/app/src/index.ts`), and the CLI only transports it (ADR-021).
- Facade gaps get proposed upstream, not patched in app code: no `mode=ro` in ts-db meant an approved local workaround plus a follow-up proposal to ts-db, not a new DB open path in Spur.

### Errors found and fixed

- `openExistingDb` opens **read-write**, migrates nothing, creates a missing file and sets no `busy_timeout`. Fixed by an existence check before the open, `SELECT`s only, and a `finally` close; `SQLITE_BUSY` maps to skip reason `locked`, so a missing DB can never be created as a side effect of reading.
- Registry names are not unique (the live registry lists `knowledge-kit` twice plus several `kk-editor-project-*` template copies). Fixed by keying identity on `realpath` and collapsing entries that share a git root commit (`git rev-list --max-parents=0 HEAD`), so a copied repo cannot manufacture "cross-project" recurrence.
- Source tables were assumed, not verified. Actual shapes: `rule_runs` holds aggregate counts only (per-rule rows live in `rule_eval_runs`, `status ∈ done|failed|running`), `decision_logs.outcome ∈ accepted|fallback|rejected`, `verified-outcome` is a per-project scalar rate (not a signature), and `evolution_proposals` exists only on builds carrying I622. Fixed by three concrete signature sources and a per-source warning when a table is absent — a missing table skips that source, never the project.
- Rule *findings* were originally treated as signatures. Wrong model: a project violating a rule says nothing about a rule defect. Fixed by using failed rule **evaluations** (`rule_eval_runs.status = 'failed'`) as the `rule-error` signature.

### Patterns worth reusing

- Hash identifiers, not prose: `signatureKey = sha256(category, artifactId)`. Excerpts are redacted evidence and never enter the key, so the same defect hashes identically in unrelated repos without carrying one project's content into another.
- Structured skip over failure: `skippedProjects[]` with `remote | missing | locked | unmigrated | error` plus `sourceWarnings[]` keeps one broken project from failing the whole sweep.
- Upstream eligibility is what makes `projectCount ≥ 2` mean something: an artifact counts only if it resolves to a bundled Spur artifact (rule catalog, `config/decisions/`, `plugins/sp/`, `config/`), so project-local artifacts stay local even on id collision.
- Test seams that made AC5/AC6 cheap: inject `registry` (temp dirs), `now`, and the git root-commit resolver; seed each temp `.spur/spur.db` with only the tables that case needs.
- Wrapup doc-sync scope is mechanical: `docs/**` minus `docs/tasks*` and `docs/features/*` (`isDocSyncAllowedPath`), and the drift probe treats `apps/cli/src/commands/**` as a doc-owned surface, so a CLI verb change **must** land a `docs/` edit in the same run.

### Gotchas

- A satellite's present tense is not evidence. `rsi-cross-project-compounding-and-gepa.md` §2–§3 described `gepa-skill-optimizer.ts`, a `tier-promotion.ts` extension and a `cross-project-ingest` step in `rsi-loop.yaml`; none of them exist yet (`config/workflows/` has no `rsi-loop.yaml`), and neither does the `evolution.rsi.crossProject` config key. Repaired with an explicit §1-implemented / §2–§3-proposed status line (§6.5 separates proposed from current).
- Index ownership is per noun, not global: `spur projects` verbs are documented in `docs/design/project-switcher.md` §6, not in `docs/04_DESIGN.md` §1. Add the verb where its noun already lives, and add a §0 row only for the satellite itself.
- `docs/design/spur-team-mode-design.md` is `status: superseded` and is **deliberately absent** from the `04` §0 index; `repo-wide-tests/adr-supersession.test.ts` (g2) fails if the link comes back. History stays on disk, the pointer stays deleted.
- ADR admission for this task passed on the trust/persistence axis, not on the feature: reading every registered local project's database, keying on identifiers only, never uploading, and never creating a missing DB is a cross-module invariant (ADR-157), while the aggregator's own shapes stayed in the satellite.

### Verification evidence

- `bun test repo-wide-tests/adr-supersession.test.ts` → 10 pass, 0 fail (ADR identities/dates intact, ADR-157 additive, team-mode design still delinked).
- `bun test apps/cli/tests/consistency.test.ts` → 3 pass (`--json` claims in code still match the documented surface).
- Docs touched: `docs/00_ADR.md` (ADR-157 + 1.79.0), `docs/03_ARCHITECTURE.md` (§8.2 cross-project read boundary + 1.84.0), `docs/04_DESIGN.md` (I624 satellite row + 1.101.0), `docs/design/project-switcher.md` (§6 `signals` row), `docs/design/rsi-cross-project-compounding-and-gepa.md` (status line).
**Doc-evolve wrapup for WBS 1498 / 1499 — 2 findings, both repaired; scope clean.**

Drift report (detection → repair):

| Doc | Code says | Doc said | Repair |
|---|---|---|---|
| `docs/design/rsi-cross-project-compounding-and-gepa.md:16` | `gepa-skill-optimizer.ts`, `publishCrossProjectTier2`/receipt, `evolution.cross-project-ingest` + `rsi-loop.yaml` step all exist (`packages/app/src/evolution/*`, `config/workflows/rsi-loop.yaml:62`) | "§2–§3 are accepted design, not built … do not exist yet" | Status rewritten to "implemented as library seams", plus wiring notes in §2 (injected `RatchetDeps.optimizeSkill`, fail-closed) and §3 (deps not yet injected, `publishCrossProjectTier2` not yet called from `runRatchetTrial`) |
| `docs/03_ARCHITECTURE.md:453` (§8.2) | `evolution.cross-project-ingest` is the ledger-ingestion step, gated by `evolution.rsi.crossProject` + source-repo check (`packages/app/src/workflow/actions/evolution.ts:100-121`) | "ledger ingestion belongs to a separate workflow step that is still design" | Clause replaced; added the two fail-closed ratchet invariants (`SPUR_EVAL_PLUGIN_DIR` skill-under-test override, re-verify-at-publish). Frontmatter `version` 1.84.0 → 1.85.0 |

Checks run, no delta: `00_ADR.md` (ADR-157 already covers the I624 decisions; no reversal, no new cross-module choice → no ADR edit under §6.1); `04_DESIGN.md` index row `:124` still accurate and its indexed facts unchanged (T9) — the absent superseded-satellite row was not re-added; `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` already lists `tier2Pr`/`crossProject` and the thin YAML chain; grep for `not built|still design|does not exist yet` in `docs/design/` now returns nothing for I624; markdown links resolve; `config/rules/docs/sourced-api-claims.yaml` reports only pre-existing INFO hits in other files, none in the two edited ones.

Scope: only `docs/03_ARCHITECTURE.md` and `docs/design/rsi-cross-project-compounding-and-gepa.md` changed by me. The `docs/tasks5/1498*`, `docs/tasks5/1499*` and `packages/app/**`, `config/workflows/rsi-loop.yaml` modifications predate this session (pipeline writes) and were left untouched.

Unverified/residual observation (not documented as live): the composition root passes no `EvolutionActionsDeps`, so the whole `evolution.*` builtin family is registered only in tests — pre-existing since 1496, worth its own task.

Learnings artifact written to `.spur/run/083eceb4-6349-4e51-bb8b-e2aa23f9a8ca-wrapup-learnings.md`.

# Working learnings — wrap 1498 / 1499 (feature I624, RSI Phase 4)

## 2026-11-29 — 1498 Reflective GEPA skill and prompt optimizer

### Conventions
- New evolution capability goes in `packages/app/src/evolution/` with injected runners (`runAgent`, `runEval`, `runCmd`) and optional deps (`RatchetDeps.optimizeSkill`), so unit tests drive fakes and production has no hidden I/O path.
- Order work cheapest-first: free guards (overfit guard, structural pre-gate) → tokens (tuning eval) → biggest spend last (holdout, best candidate only). A reject must happen before any eval token is spent.
- Env-dependent behavior reads through `getEnvVars()` as an injected parameter, so a test passes an env object instead of mutating the process.
- The optimizer is a mutation strategy, not a second loop: caps, lanes, receipts and SIM stay in the ratchet runner (1494). Reuse wins over a parallel pipeline.

### Errors fixed
- A Pareto "win" on `plugins/sp/skills/**` measured the *installed* plugin, not the lane edit. Fix: `SPUR_EVAL_PLUGIN_DIR=<lane>/plugins/sp` plus a per-executor `canLoadPluginDir` declaration, failing closed with `skill-eval-unsupported`. Any future eval of a skill/workflow patch needs that override or its score is noise.
- Eval worktrees start at HEAD, so an uncommitted lane edit is invisible. The candidate must be committed in the lane before eval.
- `plugin-smoke` needs `superskill` on PATH; a missing binary is `pre-gate-unavailable`, never a pass.
- Task-agnostic guard became concrete: no `ProjectRegistry.list()` name, no home path, no absolute path in added lines, and ≤ 40 net added lines. This catches both overfitting and prompt bloat before eval.

### Gotchas
- `rg -rn PATTERN` silently replaces matches with the string "n" (`-r` is `--replace`), producing plausible-looking but corrupted output. Use `rg -n`; `-r` always consumes the next argument as its replacement.

## 2026-11-29 — 1499 Cross-project Tier-2 PR factory

### Conventions
- Outward actions stay opt-in: a Spur task is the default delivery, `gh pr create` runs only with `evolution.rsi.tier2Pr: true`, and a `gh`/remote failure still leaves the task.
- Enforce "no auto-merge" structurally, not by prose: the runner allowlists `pr create` only, and a test asserts no argv contains `merge` or `--auto`.
- Re-verify at the edge: publish re-reads the source-repo check, the signal sidecar (`crossProject`, `projectCount >= 2`), the holdout PASS in the receipt and SIM memory instead of trusting earlier steps. A stale sidecar refuses with `cross-project-evidence-missing`.
- Gate a cross-project loop step on identity: run only when the checkout is `@gobing-ai/spur` and `evolution.rsi.crossProject: true` (default false), so downstream projects never file against themselves.
- Workflow wiring stays thin: one builtin (`evolution.cross-project-ingest`) between `canary-settle` and `cycle`, then `build:bundle` and `spur workflow validate`.

### Errors fixed
- "Open a PR against spur-new from main in a detached worktree" conflicted with the shipped lane model. Resolution: lanes stay `sp/run-<wbs>-<attempt>`; push the lane branch under `rsi/gepa-<signatureKey[0:12]>` only when publishing.
- `projectCount` had no ledger column, so promotion re-reads the 1497 sidecar rather than adding a schema column for one gate.

## 2026-11-29 — doc wrap for 1498 / 1499 (docs only)

### Conventions
- Refine usually pre-updates the feature's design satellite while implementing; the residue is the status line. After an implementation task, grep `docs/design/` for `not built|still design|does not exist yet` before writing new prose.
- `docs/03_ARCHITECTURE.md` §8.2 owns cross-module evolution invariants (read boundary, fail-closed eval, re-verify-at-publish). Bump `version` minor and `updated_at` in the same edit; the index row in `04` stays untouched when the satellite's indexed facts do not change.
- A row absent from `docs/04_DESIGN.md` for a superseded satellite is intentional; do not re-add it.

### Pitfalls
- The composition root (`packages/app/src/services/workflow-engine-factory.ts`) passes no `evolution` deps, so every `evolution.*` builtin is registered only where those deps are injected (today: tests). Documentation must state "registered as a seam" rather than claim the loop runs.
- `publishCrossProjectTier2` is exported and tested, but `runRatchetTrial` still delivers Tier 2 through `promoteTier2`; do not describe the cross-project gate as live until a caller wires it.
- The per-agent plugin-dir flag map verifies only `claude → --plugin-dir`; the shared fallback is unverified for other agents, so an adapter must claim `canLoadPluginDir` only after its own flag is confirmed.
**Wrapup drift repair — task 1506 complete.** Wrote only inside `docs/`; no code or corpus writes.

## Drift report

**Checks run (detection):** recursive static-specifier walk of the `@gobing-ai/spur-config` core graph; `packages/{config,app}/package.json` dep classification; `grep` of ts-db imports in `packages/app/{src,tests}`; satellite/index cross-reference sweep for the moved symbols; frontmatter vs §4.1 rows; `git log` recency.

| Fact checked | Code says | Doc said | Verdict |
|---|---|---|---|
| Core graph is Workers-safe | 4 local files; external specifiers exactly `["@gobing-ai/ts-utils","zod"]`, 0 `node:*`/`bun:*`/`yaml` | `03:91-98` + `design/configuration-contracts.md:246-247` list exactly this | accurate, no edit |
| `./loader` owns `projects` + `slash-commands` | `loader.ts:52-53`; core re-exports removed | both docs say so | accurate |
| `@gobing-ai/ts-utils` declared | `packages/config/package.json:19` | recorded | accurate |
| `ts-db` in `packages/app` | devDependency only; `src/` has string literals only, tests import `createDbAdapter` | `03:42` "sole ts-db importer"; `03 §8.1` rule 1 unqualified | **drift → repaired** |
| `04` metadata | row removal edited today | `version 1.102.0 / updated_at 2026-11-30` | **drift → repaired** |
| Superseded team-mode satellite | file on disk, `status: superseded` | row absent from `04` | intentional — not re-added (pinned by `adr-supersession.test.ts` g2) |

**Repairs applied**
- `docs/03_ARCHITECTURE.md:42` — "sole **runtime** ts-db importer (ADR-011)".
- `docs/03_ARCHITECTURE.md §8.1` rule 1 — added the `packages/app` devDependency-only test surface clause.
- `docs/04_DESIGN.md:5,8` — `version 1.103.0`, `updated_at 2026-12-01` for its in-tree content edit.

ADR-027's "dependency-free → Workers-safe" wording was already corrected in place and is a legitimate §6.1 editorial fix (core always depended on zod); number, title and date preserved. Constitution untouched (no §6.8 scope).

**Verification:** `repo-wide-tests/adr-supersession.test.ts` 10 pass; `apps/cli/tests/consistency.test.ts` 3 pass; `a93-script-ownership` + `a94-shipped-surface` 24 pass; core-graph repro 0 violations.

Skipped: full `bun run test:heavy` and `test-cf` (unaffected by doc-only edits, already gated at implement). Risk: none beyond a markdown table in `design/configuration-contracts.md` being visually ragged — deliberately not reflowed.

---

# Working learnings — run 4ee69151 (wrapup, task 1506)

## 2026-12-01 — 1506 (fix package boundary conflicts F-0017/F-0018/F-0019)

### Conventions

- **Package entry points encode runtime portability.** `@gobing-ai/spur-config` core (`.`) must stay zod + `@gobing-ai/ts-utils` only; anything reaching `node:*`/`node:fs` (here `projects.ts`, `slash-commands.ts`) belongs on the existing `./loader` subpath. Prefer extending `./loader` over inventing a new subpath export — `loader.ts` already re-exported `./projects`.
- **Express test-only usage as `devDependencies`.** `packages/app/tests/**` imports `createDbAdapter` from `@gobing-ai/ts-db` while `packages/app/src/` has zero static imports, so the manifest now says `devDependencies` and `packages/domain` keeps the sole *runtime* consumer role (ADR-011). Moving an already-cataloged dep between the two blocks needs no `bun install`.
- **Symbol migration is a compiler job, not a review job.** Split mixed imports (`ProjectEntry`, `projectEntrySchema`, `resolveProjectPrefix`, `getSlashCommandsFilePath` → `@gobing-ai/spur-config/loader`; `buildConfigFromEnv`, `spurConfigSchema` → core) by running per-workspace `typecheck` until all seven workspaces report zero errors, rather than grepping file lists from the design.
- **Cross-workspace tests import the package index.** Replacing `../../../../packages/domain/src/...` with a new named export from `packages/domain/src/index.ts` is the fix; deep relative paths across workspace boundaries are the defect.

### Patterns

- **Invariant tests over convention prose.** `packages/config/tests/core-portability.test.ts` recursively walks static `import`/`export … from` specifiers from `src/index.ts` and fails on any `node:*`, `bun:*` or `yaml` specifier, plus asserts the core no longer re-exports `./projects` / `./slash-commands`. A documented seam that only review enforced now fails a test.
- **Editorial ADR correction, not a new ADR.** "dependency-free core" was already wrong (the core always depended on zod). Correcting it in place to "Workers-safe" preserves the decision, its number, title and date; `repo-wide-tests/adr-supersession.test.ts` compares issued headings and dates against `git HEAD`, so it passes only if the edit stays editorial.
- **Phantom dependencies surface as re-exports, not imports.** `index.ts` re-exported `@gobing-ai/ts-utils` env helpers while the manifest never declared it — check `package.json` against the real import graph, not against the package's own docs.

### Gotchas

- **A superseded satellite's absence from `docs/04_DESIGN.md` is intentional.** The `spur-team-mode-design.md` row is delinked on purpose; re-adding it fails `adr-supersession.test.ts` (g2). Do not "repair" a deliberate absence.
- **String literals look like imports.** `packages/app/src/builder/compile.ts:155,160` contains `'@gobing-ai/ts-db'` as a rewritten dynamic-import specifier, and `check-deps.ts:157` mentions it in a comment. `grep` hits there are not dependency evidence.
- **Metadata parity is part of the doc edit.** `docs/04_DESIGN.md` had a content change (row removal) with `version`/`updated_at` still at the previous day; §7.1 requires the contract dates to match the actual edit. `00` and `03` were bumped with their edits, `04` was not.
- **Growing a markdown table cell leaves the column widths stale.** The `configuration-contracts.md` §2.4 table is now visually ragged; reflowing it is churn, not a fix (§6.0 brevity). Leave the content, skip the reformat.
- **Verify the dirty tree before touching shared docs.** The working tree already carried uncommitted doc/comment edits from the preceding conflict-audit triage (F-0001–F-0016, F-0020, F-0021); confirming zero file overlap avoided folding unrelated evidence into this task's diff.

### Verification used

- `bun run check-deps` → OK; `bunx biome check` clean on changed files.
- Per-workspace `bun test`: `packages/config` (incl. 2/2 core-portability), `packages/domain` 1528 pass, `packages/app` targeted suites 79 pass, `emit-migration-sql.test.ts` 5 pass.
- Independent repro of the invariant: recursive specifier walk of the core graph = 4 local files, external specifiers exactly `["@gobing-ai/ts-utils", "zod"]`, zero violations.
- Doc gates: `repo-wide-tests/adr-supersession.test.ts` 10 pass, `apps/cli/tests/consistency.test.ts` 3 pass, `repo-wide-tests/a93-script-ownership.test.ts` + `a94-shipped-surface.test.ts` 24 pass.
Wrap complete. Drift repaired in 4 files under `docs/` (scope-clean; no task/feature corpus writes).

| Doc | What code says | What the doc said | Repair |
|---|---|---|---|
| `docs/design/rsi-proposal-queue-and-sim.md:4` | content changed 2026-12-01 | `updated_at: 2026-11-29` | bump (§4.3) |
| same `:14`, `:72` | SIM returns `positiveTrials` | "SIM negative-result lookup", "passing negative memory" | widened to positive/negative recall |
| `docs/design/rsi-cross-project-compounding-and-gepa.md:5,48` | GEPA prompt carries ≤5 promoted hypotheses + deltas (`gepa-skill-optimizer.ts:130,147`) | "SIM negative trials" only | evidence line updated, date bumped |
| `docs/help/cmd_workflow.md:25,527-535` | `--json` keys `positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil` (source CLI probe) | negative-only row/fields/prose | fixed (this was the DEFER'd P3) |
| `docs/help2/workflow.md:305-309` | same | negative-only prose | fixed |

No edits to `00_ADR.md` (additive read over existing tables — fails §6.1), `03_ARCHITECTURE.md` (§8.2 already says "SIM memory"), or `04_DESIGN.md` (pointer/title unchanged; §4.5, and the absent superseded-satellite row stays absent).

Verification: `help-docs-parity` + `command-flag-parity` 107 pass / 0 fail; `bun run test-pre-check` 48 rules pass; diff = 4 files, all `docs/`. `bun run test-post-check` fails on a pre-existing stale coverage-certification artifact ("run 4c4bc66d superseded…") unrelated to a docs diff. Gotcha found: the linked `spur` binary predates 1509 (`--json` lacks `positiveTrials`), while `bun run apps/cli/src/index.ts workflow memory --json` matches the docs — `bun link` + `build:bundle` are pending.

Learnings written to `/Users/robin/xprojects/spur-new/.spur/run/cb0b84b0-50fe-4439-995a-6cecba5141cb-wrapup-learnings.md`:

# Working learnings — wrap of 1509 (2026-12-01)

Batch: 1 task, WBS 1509 (feature I625). Doc-drift repair landed in 4 files, all under docs/.

## 2026-12-01 — 1509 · Extend SIM lookupMemory with positive promoted-trial recall

### Conventions that paid off

- Additive read over the existing seam beats a new artifact. `evolution_trials` already persisted
  `outcome` and `measured_delta_json`, so positive recall shipped as one DAO read
  (`EvolutionTrialDao.listPositive`) with zero migrations, zero new files, zero new CLI nouns. The
  same reasoning rejected a separate `EXPERIENCE.md` experience file.
- Give the new query verb a shared predicate with its twin instead of refactoring both. One
  `outcome IN (…)` helper (`packages/domain/src/dao/evolution-trial-dao.ts:227-242`) keeps
  `listNegative` SQL byte-identical while `listPositive` mirrors it; existing negative tests stay
  valid as regression evidence.
- Recall must not become suppression. `positiveTrials` is returned beside `negativeTrials` but
  `suppressionReason` reads only negatives and cooldowns
  (`packages/app/src/services/evolution-service.ts:296-315`). Assert that in the service test, not
  just in prose.
- Rename a public type with a compat alias, not a break: `GepaNegativeMemory` → `GepaSkillMemory`
  kept as a type alias so callers and tests stay green
  (`packages/app/src/evolution/gepa-skill-optimizer.ts:61-68`).
- A `--json` verb that envelopes the whole service result gains new fields for free. `positiveTrials`
  needed only human-output lines (`apps/cli/src/commands/workflow/evolution.ts:194-222`); check the
  envelope before adding output plumbing.

### Errors fixed and gotchas

- DAO reads over optional ledger tables must tolerate their absence (`isMissingTable`), mirroring
  `listNegative`; otherwise `spur workflow memory` throws on a fresh project.
- Prompt injection needs a hard cap and an empty case: positives capped at 5
  (`gepa-skill-optimizer.ts:130`), measured delta rendered as `(measured delta: …)` while an empty
  delta is dropped, and an empty list renders `(none)` rather than a dangling heading.
- Class sweep, not single-surface sweep: the task named three doc surfaces, but a contract field
  also appears in the help trees. `docs/help/cmd_workflow.md` (subcommand row, `--json` field list,
  prose) and `docs/help2/workflow.md` still described SIM as negative-only until this wrap. When a
  payload gains a field, grep `docs/help/` and `docs/help2/` too.
- The linked CLI can lag source. `spur workflow memory --json` returned no `positiveTrials`
  (stale linked binary) while `bun run apps/cli/src/index.ts workflow memory --json` returned
  `[cooldownActive, cooldownUntil, cooldowns, negativeTrials, positiveTrials]`. Probe via source,
  and after CLI changes rerun `bun link` and `bun run --filter @gobing-ai/spur build:bundle`.

### Doc-evolve patterns (constitution §4.3, §4.5, §6.1, §7.2)

- `updated_at` is part of the repair. Both RSI satellites still said 2026-11-29 after a 2026-12-01
  content edit; §4.3 requires the refresh, it is not bookkeeping.
- A prompt-contract change ripples into every satellite whose owned fact changed: the GEPA evidence
  line in `docs/design/rsi-cross-project-compounding-and-gepa.md` §2 said "SIM negative trials"
  and needed the positive clause, not only `docs/design/rsi-proposal-queue-and-sim.md`.
- No `04` edit was required: the satellite row and pointer were unchanged (§4.5 — update an index
  only when its pointer, title, or indexed state changes), and an absent row for a superseded
  satellite stays absent.
- No ADR entry: an additive read over existing tables touches no boundary, trust model or
  dependency direction (§6.1). A PASS review and green tests are receipts, not architecture.
- No constitution edit (§6.8): fixing stale projections is §7.2 work, not governance.

### Verification used this wrap

- `(cd plugins/sp && bun test tests/help-docs-parity.test.ts tests/command-flag-parity.test.ts)` →
  107 pass / 0 fail (help trees still match the live noun/verb/flag surface).
- `bun run test-pre-check` → all 48 rules passed.
- `bun run test-post-check` → blocked by an unrelated stale coverage-certification artifact
  ("run 4c4bc66d superseded earlier certification"); needs `bun run test:full`, pre-existing and not
  caused by a docs-only diff.
- `git status --short` → 4 modified files, all under `docs/`; no task/feature corpus writes.

### Still open

- The "≥3–5 real promoted rows" trigger is unproven against live output: `spur workflow memory --json`
  on this checkout answers `positiveTrials: []`, so production GEPA scoping has only met fixtures.
- Deferred P3 from the 1509 review: the AC2 anti-leak assertion re-proposes the promoted hypothesis
  on a different `findingKey`/target than the promoted row, so a same-target leak into suppression
  would still pass. The shipped path is clean; the test-rigor gap remains.

Skipped: full `spur-check` / `test:full` (docs-only diff; post-check is blocked by the pre-existing coverage artifact). Risk: the linked `spur` binary is stale, so a manual `spur workflow memory --json` on this machine still shows the old payload until you relink.
Doc-evolve wrap for 1509 done. One residual drift found and repaired; scope-clean (`git status` = one file, inside `docs/`).

**Drift report**

| Doc | Code/runtime says | Doc said | Repair |
|---|---|---|---|
| `docs/design/spur-artifact-evolution.md:132` (§5.1) | `spur workflow memory --json` returns `positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil` (source-CLI probe) | prior `rejected/reverted/error` trials + cooldowns only — negative-only read | widened to positive + negative recall, stated that only negatives/cooldowns suppress, added the `rsi-proposal-queue-and-sim.md` §2.2 owner link |
| same `:6` | content changed 2026-12-01 | `updated_at: 2026-10-06` | bumped (§4.3) |

**Cleared with evidence, no edit**
- `docs/00_ADR.md` — no entry: additive read over existing tables changes no boundary/trust/dependency direction (§6.1). ADR-157 untouched.
- `docs/03_ARCHITECTURE.md` §8.2 — already generic ("SIM memory at publish time").
- `docs/04_DESIGN.md` — satellite row "RSI Phase 2 … (I622)" and its pointer unchanged (§4.5); the deliberately absent superseded-satellite row was left absent.
- `docs/design/rsi-proposal-queue-and-sim.md`, `rsi-cross-project-compounding-and-gepa.md`, `docs/help*/` — already synced by 73e7b82ab/5ec0de56c.

**Verification:** relative-link check on the edited satellite → all targets exist; `git status --short` → 1 modified path under `docs/`; learnings artifact written to `/Users/robin/xprojects/spur-new/.spur/run/cacf2e83-b190-428c-ada8-f9294603914d-wrapup-learnings.md`. Not run: full `spur-check`/`test:full` (docs-only diff).

Skipped: corpus/docs gates beyond the link check; risk: the linked `spur` binary still lags source, so a manual `spur workflow memory --json` shows the old payload until relinked.

# Working learnings — wrap of 1509 (2026-12-01)

Batch: 1 task, WBS 1509 (feature I625, "Extend SIM lookupMemory with positive promoted-trial recall").
Residual doc drift repaired in one file, all under `docs/`. Learnings are grouped by date and task WBS.

## 2026-12-01 — 1509 · Extend SIM lookupMemory with positive promoted-trial recall

### Conventions that held up

- Additive read over the existing seam, not a new artifact. `evolution_trials` already persisted
  `outcome` and `measured_delta_json`, so positive recall became one DAO read
  (`EvolutionTrialDao.listPositive`) with zero migrations, zero new files, zero new CLI nouns. The
  same reasoning rejected a separate `EXPERIENCE.md` experience file.
- One shared `outcome IN (…)` predicate behind both list verbs
  (`packages/domain/src/dao/evolution-trial-dao.ts:227-242`) keeps `listNegative` SQL unchanged and
  makes the existing negative tests stay valid as regression evidence — cheaper than refactoring both.
- Recall must not become suppression. `positiveTrials` rides beside `negativeTrials`, while
  `suppressionReason` reads only negatives and cooldowns
  (`packages/app/src/services/evolution-service.ts:296-315`).
- Rename a public type with a compat alias, not a break: `GepaNegativeMemory` → `GepaSkillMemory`
  kept as a type alias (`packages/app/src/evolution/gepa-skill-optimizer.ts:61-68`).
- A `--json` verb that envelopes the whole service result gains new fields for free; only human
  output needed plumbing (`apps/cli/src/commands/workflow/evolution.ts:194-222`).

### Doc-evolve patterns (constitution §4.3, §4.5, §6.1, §7.2)

- The class sweep is not finished after one pass. The previous wrap fixed four files (the two RSI
  satellites plus `docs/help/` and `docs/help2/`) and still left a fifth surface: the I21 artifact
  satellite restates the SIM read as a negative-only read
  (`docs/design/spur-artifact-evolution.md` §5.1). When a payload gains a field, grep the whole
  `docs/` tree for the field's *old* enumeration nouns (`negativeTrials`, "negative trials",
  `memory --json`) excluding `docs/tasks*` / `docs/features*` — duplicated contract prose drifts
  independently of the owning satellite.
- Duplicated contract detail is the recurring cause. §5.1 of that satellite re-described the SIM
  read owned by `rsi-proposal-queue-and-sim.md` §2.2; repairing it and adding the owner link
  (`§2.2`) costs one clause and stops the next divergence.
- State the invariant, not just the added field: the repair had to say "only the negative trials and
  cooldowns suppress", otherwise the widened payload reads as if promoted rows now gate proposals.
- `updated_at` is part of the repair. That satellite still said 2026-10-06 for a 2026-12-01 fact fix
  (§4.3), two months stale before this wrap.
- Zero-change findings still need evidence. `docs/00_ADR.md` (no entry: an additive read over
  existing tables changes no boundary, trust model or dependency direction — §6.1),
  `docs/03_ARCHITECTURE.md` (§8.2 already says "SIM memory" generically), and `docs/04_DESIGN.md`
  (the satellite row "RSI Phase 2 — typed proposal queue and Self-Improvement Memory (I622)" and its
  pointer are unchanged; §4.5 updates an index only when its own facts change) were each cleared by
  a named grep/probe rather than by reading alone.
- A superseded satellite's absent row stays absent. Do not "repair" `docs/04_DESIGN.md` by re-adding
  it; `repo-wide-tests/adr-supersession.test.ts` guards that omission.

### Errors fixed and gotchas

- DAO reads over optional ledger tables must tolerate their absence (`isMissingTable`), mirroring
  `listNegative`; otherwise `spur workflow memory` throws on a fresh project.
- Prompt injection needs a hard cap and an empty case: positives capped at 5
  (`gepa-skill-optimizer.ts:130`), a measured delta rendered as `(measured delta: …)`, an empty
  delta dropped, and an empty list rendering `(none)` instead of a dangling heading.
- The linked CLI can lag source: `spur workflow memory --json` from the linked binary and
  `bun run apps/cli/src/index.ts workflow memory --json` are different builds. Probe via source;
  refresh with `bun link` + `bun run --filter @gobing-ai/spur build:bundle` after CLI changes.
- History-anatomy reports are evidence, not contracts. `docs/report/*.md` files legitimately record
  "no negative trials, no cooldowns" from their own run; they are dated evidence and must not be
  rewritten by a drift repair.

### Verification used this wrap

- Source CLI probe: `bun run apps/cli/src/index.ts workflow memory --json` → keys
  `positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil` (the shipped contract the
  docs must describe).
- Relative-link check over `docs/design/spur-artifact-evolution.md` → every non-http target exists,
  including the new `rsi-proposal-queue-and-sim.md` pointer ("link check done", zero MISSING lines).
- `git status --short` → one modified path, `docs/design/spur-artifact-evolution.md`; no
  task/feature corpus write, no file outside `docs/`.

### Still open

- The "≥3–5 real promoted rows" trigger is unproven against live output: this checkout's
  `spur workflow memory --json` answers `positiveTrials: []`, so production GEPA scoping has only met
  fixtures.
- Deferred P3 from the 1509 review: the AC2 anti-leak assertion re-proposes the promoted hypothesis
  on a different `findingKey`/target than the promoted row, so a same-target leak into suppression
  would still pass. The shipped path is clean; the test-rigor gap remains.
Drift repaired, docs-only. Evidence:

| Check | Result |
|---|---|
| `bun test repo-wide-tests/adr-supersession.test.ts` | 10 pass / 0 fail |
| `(cd apps/cli && bun test tests/consistency.test.ts)` | 3 pass / 0 fail |
| `(cd plugins/sp && bun test tests/help-docs-parity.test.ts)` | 3 pass / 0 fail |
| `(cd apps/server && bun test tests/modules/designs.test.ts)` | 4 pass / 0 fail |
| `rg -n -i "laya\|mlx\|ts-decision\|bundle-laya-worker" docs/00_ADR.md docs/03_ARCHITECTURE.md docs/04_DESIGN.md docs/design/*.md` | only intentional history + corrected current-state text |

Changed paths (all under `docs/`): `docs/00_ADR.md`, `docs/03_ARCHITECTURE.md`, `docs/design/{configuration-contracts,decision-catalog,decision-observability-and-adoption,workflow-catalogue-refactor}.md`, `docs/help/environment_variables.md`. `docs/04_DESIGN.md` needed no edit — its index points at satellites, and the absent row for a superseded satellite stayed absent. Artifact written to `.spur/run/4d3778f0-6406-44c6-824a-ba48e84598e2-wrapup-learnings.md`.

Two things I did not touch: `apps/cli/worker/laya_worker.py` (stale untracked build artifact that 1529's `.gitignore` removal exposed — deleting it is your call), and I ran no full `spur-check`/`build` because no code changed.

# Working learnings — 2026-12-03

## 1529 — Adopt the ts-libs 0.9.1 decision plane in packages/app

### Conventions

- Every decision name (`DecisionMaker`, `DecisionProvider`, `createDecisionMaker`, the error
  taxonomy) comes from `@gobing-ai/ts-ai-decision`; `@gobing-ai/ts-ai-runner` keeps only the
  coding-agent seam (`loadAgentSpecs`, `AgentSpec`, `AiRunner`, the turn driver). Rename
  `*DriverOptions` → `*ProviderOptions`; prefer `DecisionProvider` over the retained
  `DecisionDriver` alias.
- Registry readiness is an explicit allow-list, not a predicate: one `buildRegistry` helper builds
  both the serving and the probe registry — always `typesafe`, `llm-agent`, `fm-local`;
  `configured()`-gated `laya-local`, `clef`, `gemini`, `openai`; never `kev-local`.
  `only: 'configured'` was rejected because it would register `kev-local` and drop the always-on
  `typesafe`.
- Provider readiness belongs to ts-libs; Spur consumes ready providers and owns policy plus config
  mapping. Upstream built-ins replace Spur-side hosted factories (`registerHostedMakers`,
  `clefCredentials` deleted) — do not re-register what the library already ships.
- Keep Spur's documented credential variable and block the upstream fallback by passing a
  non-nullish falsy value: `clef.apiToken: CLOUDFLARE_AUTH_TOKEN ?? ''` stops the
  `CLOUDFLARE_API_TOKEN` fallback without changing the user-facing config contract.
- Optional native dependency wiring: one root `workspaces.catalog` entry (exact version, per
  `bunfig.toml`), referenced as `"catalog:"` from `optionalDependencies` in both the published
  bundle workspace (`apps/cli`) and the workspace that satisfies the peer under the isolated
  linker (`packages/app`). Never add it to `trustedDependencies`: its postinstall only fetches GPU
  execution providers, so skipping it keeps installs clean.

### Errors fixed (root cause)

- Module resolution is not evidence: four stale 0.8.9 symlinks in `packages/app/node_modules`
  survived `bun install` and kept the retired imports typechecking. Unlink only the links
  (non-recursive `rm`) before claiming the migration, then confirm `bun.lock` carries no retired
  package.
- The degrade *reason* is a behaviour contract: a throw from `defaultDecisionMaker` would turn
  `decide()`'s `error` into `no-backend` (`decide.ts:121`). Defer construction errors to ask time by
  returning `{ name: 'typesafe', ask: () => Promise.reject(error) }`.
- A blank credential is not inert: on 0.9.0 the TypeSafe provider constructed and made a real
  network round trip before rejecting 403, shipping the redacted evidence payload off-box. 0.9.1
  validates the key at construction, but the regression proof is the zero-fetch assertion, not the
  local throw.
- Probe budgets moved off `makerOptions.timeoutMs` (which no longer exists) into per-provider
  options: `typesafe: { timeoutMs }`, `fm-local: { requestTimeoutMs }`.
- Release path is the upstream seam: `DecisionService.dispose()` delegates to
  `DecisionMakerRegistry.dispose()` (plus the probe registry), so a maker owning a loaded ONNX
  agent is released at the process boundary and a one-shot command exits.

### Patterns

- Read the library migration table plus the installed `dist/*.d.ts` before designing, then probe the
  uncertain behaviour instead of assuming it: a `bun build --target=bun` proved `#laya-ts` is
  inlined and `onnxruntime-node` stays a computed runtime import, so `build:bundle` needs no new
  `--external`.
- Collapse duplicated construction into one helper when two call sites must agree (service registry
  and probe registry); readiness and registration cannot drift apart that way.
- Test seams: inject `env` and `fetch` through provider options so no test reaches the network, and
  assert machine-independent outcomes (any `DecisionConfigError` when the optional peer may or may
  not be importable in the test process).
- Retiring a public verb needs consent plus a full consumer sweep: verb registration, doc-comment
  entry, `build:bundle` fragments, `scripts/spur-dev.ts` route, `.gitignore` lines, rule
  allow-entries, envelope inventories, help pages with the matrix counts, and the `spur-cli`
  references.
- `docs/help/**` and `docs/help2/**` are hand-maintained and gated by
  `plugins/sp/tests/help-docs-parity.test.ts`: edit pages and matrix counts by hand, then run the
  parity test as the check.

### Gotchas

- Deleting `.gitignore` entries makes old local artifacts visible again: a stale
  `apps/cli/worker/laya_worker.py` now shows up as an untracked directory. Verify absence of the
  artifact separately from absence of the gitignore rule.
- A mechanical adoption must not smuggle in the next design: `kev-local`, the C3 switch semantics
  and the `error` → `no-backend` reason change all stay deferred.
- Historical records stay as written (ADR-2384 body, `concrete-spur-self.md`,
  `downstream-tooling-absorption.md`, A93/A94); current-state satellites must follow the code.
- Version drift hides in prose pins and helper names: `package.json:33 — 0.8.4` inside a risk
  paragraph, "installed backends: typesafe / laya-local", and a `--external @johnhenry/backend-webgpu`
  workaround all went stale with one dependency bump.

### Wrap drift repaired (doc-evolve, 2026-12-03)

- `docs/03_ARCHITECTURE.md`: the layer table and the runtime diagram had no `ts-ai-decision` node →
  added the dependency row and `APP --> DEC` edge (§6.4 in-place mechanism update).
- `docs/00_ADR.md`: ADR-123 named `ts-ai-runner` as the decision-plane owner, and ADR-134's
  2026-10-11 amendment described a registry `client` option Spur no longer uses → editorial in-place
  wording (package identity, past tense) plus a dated `Current reading (2026-12-03, task 1529)`;
  no decision reversed, no number or date touched.
- `docs/design/decision-observability-and-adoption.md`: the probe-deadline and `laya-local`
  lifetime bullets described the retired MLX Python worker → mechanism corrected, history kept, and
  a dated current-state bullet added.
- `docs/design/configuration-contracts.md`: the bundle section still documented the
  `--external @johnhenry/backend-webgpu` workaround → replaced with the computed-runtime-import
  fact and the documented `laya-local` degrade.
- `docs/design/workflow-catalogue-refactor.md`: the `decide` bullet attributed the DecisionMaker to
  `ts-ai-runner` → `@gobing-ai/ts-ai-decision` with the 0.9.1 built-ins.
- `docs/design/decision-catalog.md`: a stale pin in §5 (`0.8.4`) → `0.9.1`.
- `docs/help/environment_variables.md`: `TYPESAFE_API_KEY` reader named the `ts-ai-runner` typesafe
  driver → the `ts-ai-decision` built-in.
- `docs/04_DESIGN.md`: no delta needed. The index points at satellites, and a row absent for a
  superseded satellite is intentional — do not re-add it.
## 2026-12-05 — Task 1531

- Keep a stable semantic `resolutionIdentity` separate from path-bearing runtime contract hashes. Include every request-visible binding policy in the semantic projection; otherwise a same-run policy-only change silently reuses stale artifacts.
- Pure resolvers must not read host state (`process.execPath`, filesystem, clock). Host binaries belong to the materialization layer.
- Preserve one normalizer and one config loader: extract the existing private normalization seam instead of creating a second schema/validator.

## 2026-12-05 — Task 1532

- A standalone evaluator asset must ship only `node:*`/`bun:*` imports and prove execution from an installed package layout outside the checkout.
- A functional mismatch is `passed=false` with a real measured score; unqualified/noisy timing is no measurement, never zero or statistical significance.
- In-process candidate measurement needs a declared threat model. Capture the measurement intrinsics, seal the result channel and state the remaining boundary; do not turn an adversarial review into an unbounded hardening ladder.
- When replacing every state's `onEnter` in a test workflow, replace only the agent edit states — deleting the measurement/calibration/finalization actions creates a vacuous proof.

## 2026-12-05 — Task 1533

- Accuracy scoring and hard correctness are different axes: wrong ordinary answers lower accuracy, while shape/mustPass failures set `passed=false`; transport failure remains no measurement.
- Publish the exact engine-wide call ceiling in the frozen resolution manifest, derived from effective budgets and case counts, rather than only recomputing it in a test.
- Descendant-cleanup claims need a real hanging bridge and real child pid assertions. Record pids before the bridge blocks and allow startup headroom under load.

## 2026-12-05 — Task 1534

- Goal/profile preparation is an admission stage, not measured qualification. Keep the visible baseline and existing negative control; empty preparation preserves the explicit-contract route.
- Inject run identity and merged config/bundled assets through the composition root. Reject conflicting run/profile ids instead of loading config twice or creating a second selection authority.
- Host dogfood must record actual actions/questions/timestamps and distinguish fixture protocol evidence from live model quality/cost evidence.
- Real-process temp fixtures should avoid pathological per-user temp directories. On this host ~65k entries made even `bun -e 'process.exit(0)'` time out; moving fixtures to POSIX `/tmp` reduced the goal-entry suite from repeated 60 s timeouts to 10/10 in seconds without weakening assertions.
- Cap review loops at concrete requirement failures. File advisories and declared limitations instead of repeatedly reopening the same hardening class.

## 2026-12-05 — Task 1531

- Keep a stable semantic `resolutionIdentity` separate from path-bearing runtime contract hashes. Include every request-visible binding policy in the semantic projection; otherwise a same-run policy-only change silently reuses stale artifacts.
- Pure resolvers must not read host state (`process.execPath`, filesystem, clock). Host binaries belong to the materialization layer.
- Preserve one normalizer and one config loader: extract the existing private normalization seam instead of creating a second schema/validator.

## 2026-12-05 — Task 1532

- A standalone evaluator asset must ship only `node:*`/`bun:*` imports and prove execution from an installed package layout outside the checkout.
- A functional mismatch is `passed=false` with a real measured score; unqualified/noisy timing is no measurement, never zero or statistical significance.
- In-process candidate measurement needs a declared threat model. Capture the measurement intrinsics, seal the result channel and state the remaining boundary; do not turn an adversarial review into an unbounded hardening ladder.
- When replacing every state's `onEnter` in a test workflow, replace only the agent edit states — deleting the measurement/calibration/finalization actions creates a vacuous proof.

## 2026-12-05 — Task 1533

- Accuracy scoring and hard correctness are different axes: wrong ordinary answers lower accuracy, while shape/mustPass failures set `passed=false`; transport failure remains no measurement.
- Publish the exact engine-wide call ceiling in the frozen resolution manifest, derived from effective budgets and case counts, rather than only recomputing it in a test.
- Descendant-cleanup claims need a real hanging bridge and real child pid assertions. Record pids before the bridge blocks and allow startup headroom under load.

## 2026-12-05 — Task 1534

- Goal/profile preparation is an admission stage, not measured qualification. Keep the visible baseline and existing negative control; empty preparation preserves the explicit-contract route.
- Inject run identity and merged config/bundled assets through the composition root. Reject conflicting run/profile ids instead of loading config twice or creating a second selection authority.
- Host dogfood must record actual actions/questions/timestamps and distinguish fixture protocol evidence from live model quality/cost evidence.
- Real-process temp fixtures should avoid pathological per-user temp directories. On this host ~65k entries made even `bun -e 'process.exit(0)'` time out; moving fixtures to POSIX `/tmp` reduced the goal-entry suite from repeated 60 s timeouts to 10/10 in seconds without weakening assertions.
- Cap review loops at concrete requirement failures. File advisories and declared limitations instead of repeatedly reopening the same hardening class.

I'll start with the doc-evolve wrapup skill and the validated task list, then repair only the docs the constitution allows.

The wrapup list is tasks 1531–1534. I'll read the constitution edit rules and those tasks, then repair only real drift inside `docs/`.

I64's preparation seam is in the tree, but the design index and satellite still call it future work. I'll correct those current-contract labels and the citations this batch moved.

Doc drift for tasks 1531–1534 is repaired inside `docs/` only. `docs/00_ADR.md` is unchanged: goal-first preparation stays inside ADR-021 and ADR-027, so no new ADR was added. I65–I68 stay proposed, and the delinked team-mode satellite was not put back on the design index.

`docs/04_DESIGN.md` now indexes I64 as the current goal-first contract. `docs/03_ARCHITECTURE.md` points the preparation seam at that satellite. `docs/design/goal-first-measured-improvement.md` is the current code-latency and structured-prompt contract. Sibling design notes that still called those paths future, or cited old `measured-improvement.ts` lines, now match the tree.

## 2026-12-05

### 1531

- `resolutionIdentity` must hash the normalized binding record that is written to `bindings.json`, including `execution.command`, `execution.args`, warmup, iterations, sample count, spread, `maxCases`, and `exportName`. A same-run request that changes only that policy otherwise returns `ready` and reuses the stale frozen bindings.
- Keep semantic identity separate from the engine's path-bearing contract hash. Exclude run id, absolute checkout root, timestamps, and the host binary. The engine hash may differ across run ids.
- `resolveImprovement` stays host-independent. The declared runtime label is `bun`; only the materializing caller injects `process.execPath`.
- The config schema owns shape. The resolver enforces caps after the merge and returns `cap-exceeded`. It does not clamp. `null` is invalid, arrays replace, and objects merge recursively.
- Precedence is bundled profile, then merged config, then run override. Provenance labels stay `bundled`, `merged-config`, and `run-override`. Do not invent per-leaf global or project attribution from an already merged object.
- Pass the ADR-027 merged `improvement` slice and bundled asset root in. Do not call `loadSpurConfig` again from the application service.
- Explicit contract mode keeps the original path and bytes. It does not inject a profile, protected files, or defaults.
- Preparation does no model, evaluator, version-probe, or health-check subprocess.
- The root `spurConfigSchema` is non-strict, so a typo such as `improvement.profile` is stripped by the loader and a later strict entry check never sees it.
- `missingBindings` is not only unbound names. `missing-evidence` puts project file paths there.
- Target-path order is outside the semantic identity. A same-run reorder reuses the first order.
- `bindings.json` stores caller-supplied binding values with no credential redaction. Treat that artifact as sensitive.

### 1532

- The code-latency adapter imports the candidate into its own process. Capture clock, clone, key, array, math, JSON, and `Reflect.apply` primitives before that import, and do not iterate or aggregate through live prototypes.
- A hooked `Array.prototype[Symbol.iterator]` or `push` on a correctness or score path can report `passed: true` for a wrong, slower candidate. Indexed loops and index assignment close that route. The same hook on `min`/`max` spreads can zero `relativeSpread` and hide a noise refusal while the median score stays honest.
- Which clock guard fires depends on the launch path. `Bun.spawnSync` from a Bun parent refuses a patched `performance.now` as `global-mutation`. A shell `bun <asset>` launch can keep the captured `node:perf_hooks` identity and refuse as `clock-distorted` instead. Bun 1.3.14 cannot freeze that clock by binding. The behavioural probe is the fastest of five busy loops of about 5 ms, accepted only inside the ratio 0.55–2.2.
- `writeSync(1)` plus an exit-handler brace can forge one JSON score with no counted stdout write. A non-configurable `toJSON` can rewrite a refusal envelope. Nonzero exit still means the engine records no measurement. Those routes are declared, not closed in process.
- `global-mutation` is also a false positive for a good-faith shim of a watched global (`structuredClone`, `Math.max`, `Array.prototype.sort`). The descriptor does not yet tell authors not to assign those globals.
- In-process hardening is not a sandbox. The candidate is the operator's own edit. A hostile candidate only falsifies its own result and still faces final validation, source integrity, and adoption. The named upgrade is a child realm or worker that owns every timestamp and result byte.
- Relative spread above the threshold, or unmeasurable timing, is an unavailable measurement: nonzero exit and no scalar score. It is not `passed: false` and not a fabricated zero. Wrong functional results are `passed: false`.
- Do not add a second watchdog. `ProcessExecutor` owns the deadline and Unix process-group cleanup.
- Tuning and final case files are readable from the candidate snapshot, so a candidate can memoize `expected`. Hashes and final validation still run. A fixed corpus does not prove the candidate never saw the answers.

### 1533

- Publish `callBound` on `resolution.json` as `repetitions * ((2 + maxAttempts) * tuningCases + 2 * finalCases)`, with frozen budgets and case counts. It is an upper bound on serial case calls, not a cost estimate. Assert that observed calls stay inside it.
- Prove hanging bridge children by recording both pids before the block and asserting both are gone. Do not add an adapter timer. On a loaded host the 15 s deadline needed startup headroom.
- A bridge argv path check is spelling-sensitive defence in depth. The engine snapshot allow-list is what rejects undeclared files. Generated argv plus the raw engine receipt is what preserves the tuning versus final split.
- The execution binding is a one-shot stdio JSON bridge. It is not raw agent stdout and not an installed skill loader. Never build argv from candidate or case text.
- `execution.identity` is a caller-declared nonempty bridge or model version string. It is not a secret and not an automatic version probe.
- Emit summed `costUsd` only when every call reports a finite nonnegative cost. Otherwise omit it so the engine keeps null. Known evaluator spend is not complete mutation or LLM spend.

### 1534

- One preparation operation. An empty `preparationRequest` keeps contract-only routing. Contract mode rejects goal, profile, target, and overrides. Resume rejects new semantic inputs and consumes frozen artifacts. Private `--edit` does not prepare or start a run.
- Inject `context.runId`, the already merged config, and the bundled asset root from the workflow factory and builtin registration. Refuse a conflicting supplied run id or profile id. Do not reload config and do not overload approval `profile`.
- `profileId` is a projection of `preparationRequest`, not a second selection authority. Parse the request once. Keep numbers numeric. Do not coerce quoted numbers into contract fields.
- Ready means ready for visible baseline and negative control. It is not measured qualification. A hard-incorrect profile baseline is `repair-required`. A missing or invalid measurement is `baseline-unavailable`. Explicit-contract callers keep the old error text and receipt shape.
- An authorized unambiguous goal with complete bindings gets a compact summary and no routine confirmation. Preparation adds no hidden smoke process, adoption, SIM write, or scheduler activation.
- Put real-process fixtures on POSIX `/tmp`. This host's per-user temp directory had about 65k entries, and Bun startup itself timed out there.
- Fanning the four improvement suites out together once let a tie or regression case accept its first candidate. The isolated suite then passed 28/28. Treat that as load-sensitive test evidence, not a goal-entry product regression.
- Host dogfood is separate from framing-fixture tests. A fixture bridge proves protocol wiring. It does not prove live-model quality or live spend. Unknown cost stays unknown.
- Qualified fixture flows needed zero hand-authored contracts and zero routine experiment confirmations.

docs/design/goal-first-measured-improvement.md:294

## 2026-12-05 — I65 / I66 batch (1535, 1536, 1537, 1538)

### 1535 — code-peak-rss profile

- **`resourceUsage().maxRSS` is bytes on Bun** (verified 1.3.14 / Darwin arm64: an untouched child
  reports ~36 MB, a 160 MB allocation reports ~204 MB). The baseline footprint is large enough that a
  profile's `minControlSeparationBytes` is environment-specific — a universal percentage would be a
  lie.
- **Convention:** a new evaluator kind belongs in `packages/config/src/improvement.ts` (the kind list
  and the frozen control types) plus `contract.ts` (fields/required/defaults/normalize); the resolver
  and the workflow stay untouched. Anything that reads host state belongs in the asset, not the
  contract.
- **Error fixed:** judging only the LAST output per case let a candidate be right only on its final
  iteration. Compare every call in every sample — §4.1 says hard correctness per sample.
- **Error fixed:** writing control bindings next to the candidate's case files mutates the protected
  snapshot; write them under `mkdtemp` and remove them in a `finally`.
- **Gotcha:** `require-corresponding-test` wants `tests/<dir>/<module>.test.ts`, so an E2E named
  `improvement-x-e2e.test.ts` does NOT satisfy a new `improvement/x.ts`. Split the pure unit cases
  into the mirror path and keep the SQLite/process cases in the E2E.
- **Gotcha:** process-heavy suites (48 child spawns) time out when the gate runs them under coverage
  alongside many other suites. Put them in the `heavy` lane instead of `direct`.

### 1536 — loaded-skill-behavior profile

- **Blocked, not faked:** the design requires one inspected REAL-HOST loading run. With no configured
  bridge the honest outcome is `failed` with R5/AC5 UNMET — a fixture bridge proves protocol only.
  Record the exact missing capability (`execution.command` + `executionIdentity`) in the report.
- **Design detail worth keeping:** a control skill must not be the candidate entry, or the control
  cannot detect installed-baseline substitution. Enforce it in the resolver (`requireSkillControls`),
  not only in the adapter.
- **Readiness/kind detail:** the candidate's skill files are TARGETS, not protected inputs; folding
  them into `inputPaths` trips the "target overlaps protected path" refusal. Fold them into
  `targetPaths` for that kind.

### 1537 — proposal binding and qualified recall

- **Pattern:** keep the binder PURE (`lineage.ts`) and inject one reader function; the reader factory
  is the only effectful helper and it does exactly two reads. That makes "preparation writes nothing"
  testable with a service whose write methods throw.
- **Gotcha:** the verdict checker requires EXECUTABLE evidence for behaviour-bearing ACs — a
  `static-ref` AC row is downgraded to PARTIAL by `evidence-rule-failed`, which blocks completion.
  Declare `test` evidence and make it real.
- **Gotcha:** a `.spur/run/<run>-*-answer.txt` file is consumed per state visit; each re-review needs
  the file written again, or `continue` refuses with "expected file(s) missing".

### 1538 — evidence-qualified outcome recording

- **Pattern:** the deterministic trial id IS the idempotency guard — a replay is a primary-key hit, and
  the proposal status/cooldown move in the same `recordWithStatus` batch as the trial insert.
- **Gotcha:** `recordTrial({outcome:'error'})` requires a root cause even when it is only used to move
  a proposal into `evaluating`; a fixture that forgets it fails before the test's subject runs.
- **Gotcha:** the FSM halts at the current state when an `onEnter` action returns `ok:false`, so a
  record-only refusal reported that way ends at `prepare`, not `failed`. Report the refusal as a
  decision (`setVars` + `ok:true`) and let the guards route recorded/replayed → done, refused → failed.
- **Composition:** `builtins.ts` already receives `evolution.getDb`; wiring the lineage reader and the
  outcome recorder there is ~15 lazy lines and opens no database unless a request asks for one.

## 2026-12-05 — I65 / I66 batch (1535, 1536, 1537, 1538)

### 1535 — code-peak-rss profile

- **`resourceUsage().maxRSS` is bytes on Bun** (verified 1.3.14 / Darwin arm64: an untouched child
  reports ~36 MB, a 160 MB allocation reports ~204 MB). The baseline footprint is large enough that a
  profile's `minControlSeparationBytes` is environment-specific — a universal percentage would be a
  lie.
- **Convention:** a new evaluator kind belongs in `packages/config/src/improvement.ts` (the kind list
  and the frozen control types) plus `contract.ts` (fields/required/defaults/normalize); the resolver
  and the workflow stay untouched. Anything that reads host state belongs in the asset, not the
  contract.
- **Error fixed:** judging only the LAST output per case let a candidate be right only on its final
  iteration. Compare every call in every sample — §4.1 says hard correctness per sample.
- **Error fixed:** writing control bindings next to the candidate's case files mutates the protected
  snapshot; write them under `mkdtemp` and remove them in a `finally`.
- **Gotcha:** `require-corresponding-test` wants `tests/<dir>/<module>.test.ts`, so an E2E named
  `improvement-x-e2e.test.ts` does NOT satisfy a new `improvement/x.ts`. Split the pure unit cases
  into the mirror path and keep the SQLite/process cases in the E2E.
- **Gotcha:** process-heavy suites (48 child spawns) time out when the gate runs them under coverage
  alongside many other suites. Put them in the `heavy` lane instead of `direct`.

### 1536 — loaded-skill-behavior profile

- **Blocked, not faked:** the design requires one inspected REAL-HOST loading run. With no configured
  bridge the honest outcome is `failed` with R5/AC5 UNMET — a fixture bridge proves protocol only.
  Record the exact missing capability (`execution.command` + `executionIdentity`) in the report.
- **Design detail worth keeping:** a control skill must not be the candidate entry, or the control
  cannot detect installed-baseline substitution. Enforce it in the resolver (`requireSkillControls`),
  not only in the adapter.
- **Readiness/kind detail:** the candidate's skill files are TARGETS, not protected inputs; folding
  them into `inputPaths` trips the "target overlaps protected path" refusal. Fold them into
  `targetPaths` for that kind.

### 1537 — proposal binding and qualified recall

- **Pattern:** keep the binder PURE (`lineage.ts`) and inject one reader function; the reader factory
  is the only effectful helper and it does exactly two reads. That makes "preparation writes nothing"
  testable with a service whose write methods throw.
- **Gotcha:** the verdict checker requires EXECUTABLE evidence for behaviour-bearing ACs — a
  `static-ref` AC row is downgraded to PARTIAL by `evidence-rule-failed`, which blocks completion.
  Declare `test` evidence and make it real.
- **Gotcha:** a `.spur/run/<run>-*-answer.txt` file is consumed per state visit; each re-review needs
  the file written again, or `continue` refuses with "expected file(s) missing".

### 1538 — evidence-qualified outcome recording

- **Pattern:** the deterministic trial id IS the idempotency guard — a replay is a primary-key hit, and
  the proposal status/cooldown move in the same `recordWithStatus` batch as the trial insert.
- **Gotcha:** `recordTrial({outcome:'error'})` requires a root cause even when it is only used to move
  a proposal into `evaluating`; a fixture that forgets it fails before the test's subject runs.
- **Gotcha:** the FSM halts at the current state when an `onEnter` action returns `ok:false`, so a
  record-only refusal reported that way ends at `prepare`, not `failed`. Report the refusal as a
  decision (`setVars` + `ok:true`) and let the guards route recorded/replayed → done, refused → failed.
- **Composition:** `builtins.ts` already receives `evolution.getDb`; wiring the lineage reader and the
  outcome recorder there is ~15 lazy lines and opens no database unless a request asks for one.

Drift repaired — scope stayed inside `docs/` (3 files, no task/feature corpus, no re-added superseded row).

**Drift findings vs. reality (tasks 1569–1571, commit `e8f960cac`)**

| Doc | What code says | What the doc said | Repair |
| --- | --- | --- | --- |
| `docs/design/project-switcher.md` §Port assignment / §6 verb table / §Port semantics | `--all` on `start`+`stop` with `[target]` optional, per-row `started\|stopped\|alreadyRunning\|skipped\|failed`, exit 1 iff any row failed; `add --port` sets/clears pin with range/gateway/duplicate/remote refusals; `list --json` spreads `preferredPort`; precedence live-port → adopt → `--port` → `preferredPort` → band, strict free-check (`packages/app/src/services/project-start.ts:474`) | No pin, no `--all`, `add` without `--port`, old allocation bullets | Updated all four contracts + link to `project-gateway.md` §11 |
| `docs/design/project-gateway.md` frontmatter | §11 content edited 2026-12-11 | `updated_at: 2026-12-01` | Date refreshed |
| `docs/04_DESIGN.md` index row + frontmatter | Gateway satellite now owns fleet `--all`, pin schema, card lifecycle endpoints | Row described only pre-K47 scope; `updated_at: 2026-12-07` | Row summary extended, `1.112.0 → 1.113.0`, date refreshed |

**No delta:** `docs/00_ADR.md` (ADR-037 amendment already records the config-vs-runtime registry boundary and strict bind), `docs/03_ARCHITECTURE.md` (gateway paragraph's "owns no project runtime" invariant still holds; lifecycle endpoints are surface, not a boundary change), `docs/design/project-gateway.md` §11 body (already matched shipped behavior).
**Not checked / out of scope:** root `DESIGN.md` card tokens (outside `docs/`), and no browser re-check of the gateway page.

Artifact: `/Users/robin/xprojects/spur-new-runall-k47-852e/.spur/run/b3997dd1-18f9-420c-9e7c-e9b58125484c-wrapup-learnings.md`

# Working learnings — feature K47 fleet operations

## 2026-12-10 — 1569 `projects start|stop --all`, `restart-daemon` fleet stop

- A flag shared by two verbs must be declared once in `SHARED_OPTIONS` (`apps/cli/src/commands/shared-options.ts`), not repeated as literals: `shared-option-parity.test.ts` fails on divergence. Adding `--all` there forced the four pre-existing literal `portProjects` declarations to migrate in the same edit — an additive option can still be a 5-file change.
- Reuse the single-entry services in a sequential loop instead of a new fleet service. Parallel starts were rejected because `ProjectRegistry.allocatePort` band-probes race between concurrent starts and the spawn memory spike is unbounded per project count.
- A dead-but-nonzero registered port is a *stopped* row that also resets the port to `0`; the loop heals the stale registry as a side effect of stopping rather than reporting a failure.
- Remote entries are `skipped` and never probed or signaled — the same rule already used by `stopRegisteredProject`/`healStale`; violating it destroys the only record of where a remote serve runs.
- Text mode of a per-entry command needs one line per row (single-target stop was silent on success). Machine mode is `{ok, results[]}` with `ok` false iff any row failed, and the exit code mirrors `ok` — do not exit 1 on the first failure and skip the rest of the fleet.
- The operator-facing `restart-daemon` script lives in `package.json`, not in CLI source: changing rebuild semantics means editing the script body (`projects stop .` → `projects stop --all`) and checking nothing else spells the old form.

## 2026-12-10 — 1570 pinned `preferredPort` in `projects.json`

- Do not overload an existing field to add configuration. `port` mixes runtime state (`0` = stopped) with the operator's wish for a stable port, so the pin went into a separate additive field: overloading `port` would make every `stop` erase the pin.
- Prefer an additive field under the current `schema_version` over a version bump. A `schema_version: 2` file would make older binaries refuse the whole registry; an unknown key at worst gets dropped when an old binary rewrites the file. Record that ceiling instead of pretending it is closed.
- Latent bug pattern worth remembering: a start path that takes an explicit port but never checks it is free will read a *foreign* listener through the readiness poll and record the port as its own. The free-check (`isPortAvailable`) must precede the spawn, not the bind failure.
- A helper that already takes a "preferred" parameter may be a decoy. `allocatePort(preferredPort, reserved)` is a *soft* hint that silently falls back to the band; a pin is strict and must be resolved by the caller so a held port fails loudly instead of relocating the project.
- Band allocation claims pins, not ports: every entry's `preferredPort` joins the claimed set while the entry is stopped (`project-registry.ts:556-560`), otherwise the band hands out a pin and the next strict start fails.
- Precedence must be stated once and tested in that order: live registered port → owner-claim adoption of a live serve → explicit `--port` → `preferredPort` → band (`packages/app/src/services/project-start.ts:474-482`). Adoption wins over the pin because adopting a running serve is not the same decision as binding a port.
- `upsert` merges onto the existing entry, so path-heal and a repeat `projects add` without `--port` preserve the pin for free — verify that property instead of adding a preservation branch.
- One resolving path covers CLI and gateway: the gateway lazy start routes through `startRegisteredProject`, so the strict-bind fix needed no second code path.
- Validation belongs beside the existing write validation and must refuse without writing: range 1024–65535, gateway port, another local entry's pin, and any remote host (`packages/app/src/services/project-registry.ts:86-115`; the gateway-port check sits in the CLI).

## 2026-12-10 — 1571 gateway project cards

- `running: entry.port > 0` is registry state, not liveness. A stale nonzero port renders a dead project as Running; both the card and `/api/health` must use the loopback probe (`isPortLive`).
- Probe with `Promise.all`, not serially: N stopped projects otherwise cost N × 200 ms per page render.
- `GatewayDeps` is shared by the CLI gateway (`apps/cli/src/commands/self/serve.ts`) and `apps/server/src/gateway.ts`. A new capability goes in as an *optional* dep with an explicit 501 when absent, matching `removeProject`, so the server-side gateway keeps compiling and stays honest instead of silently no-op'ing.
- `gatewayGuard` already host-allows and CSRF-checks non-safe methods, so new mutation endpoints inherit safety by sitting behind it — check that before inventing a second guard.
- `stopRegisteredProject` verifies *path identity*, not who started the process, so the gateway can stop a serve the CLI started. Starter identity would have been the wrong ownership test.
- Coalescing with the lazy-start in-flight map is what stops a button click and a proxied request from spawning two serves; a lifecycle endpoint added beside the proxy must join that map.
- Status must be text plus `data-state`, not color alone, and buttons need `aria-label`, disabled + `aria-busy` in flight, and an inline `role="status"` error — the no-build server-rendered page has no component library to supply accessibility.

## 2026-12-11 — 1569–1571 shipped (commit e8f960cac) and wrap-up doc repair

- Design-time satellites are not proof of sync. `docs/design/project-gateway.md` §11 was written before implementation and shipped intact, so the wrap-up drift sat in the *sibling* owner: `docs/design/project-switcher.md` still described port assignment without the pin and its `spur projects` verb table without `--all`/`--port`. Grep every satellite for the old contract wording (port allocation, verb tables), not just the one named in the task.
- A satellite edited during the feature keeps its design-time `updated_at` unless someone bumps it; fix the frontmatter date in the same change (§4.3) instead of leaving a 2026-12-01 date on 2026-12-11 content.
- The `04` index row states the satellite's indexed scope, so a materially new section (fleet lifecycle) belongs in that one row — pointer unchanged, summary refreshed, version minor-bumped. A row for a superseded satellite is deliberately absent; do not re-add it.
- Escape `|` inside inline code in a Markdown table cell (`projects start\|stop --all`); an unescaped pipe silently splits the row and the table renders as garbage.
- Feature-scoped verify can fail only on environment-dependent heavy E2E tests (dsh executor timeout, installed Codex CLI exit 1) that fail identically on the untouched base tree. Report those as pre-existing/unavailable separately with the base-tree comparison; never fold them into the task's own verdict.

## 2026-12-12 — Task 1572

- Reuse the descriptor-based reader for bounded local file access. The runtime FileSystem seam supplies directory metadata.
- Verify source previews in the built Board with a real Git fixture. The check covers Markdown fences and embedded HTML as literal text.

## 2026-12-12 — Task 1572 test lanes

- The test lane generator refreshes the root subprocess lane and preserves heavy classifications. Record a new Chromium test in the heavy manifest as well.
## 2026-12-13 · 1589 (F97)

- **A task that edits the workflow running it drifts its own run.** `task-pipeline.yaml` is part of
  the launched definition digest, so every resume after the edit needs `--force`
  (`workflow continue … --force`) and the warning records both digests. Expected for this task
  class, not a defect — but budget for it instead of treating the refusal as a blocker.
- **`context.fs.resolve()` is project-rooted while `context.fs.writeFile(relative)` is
  process-cwd-rooted.** A run artifact written by the first rule and read by the second lands
  somewhere else, and the symptom is a `manifest-missing` rejection that looks like a logic bug.
  Pick one root per artifact and use it on both sides.
- **Workflow validation (1233 R2) tracks prompt-named paths, not gate producers.** A path an
  `agent.run` prompt names must be declared in its `inputs:` (or produced by a tracked step); a new
  `command.gate` that writes it does not count.
- **`task verdict --json` prints the artifact body, not an envelope.** Parse the whole stdout;
  slicing from the last `{` yields invalid JSON. `--json-envelope` is the opt-in wrapper.

## 2026-12-13 · 1590 (P13)

- **The action-budget ratchet is a change record, not a wall.** A new pipeline action means raising
  `TASK_ACTION_BUDGET` with a comment naming the task and the reason — the same file that pins the
  budget pins the rationale.
- **Degradation sources are worth keeping distinct.** `missing-catalog` vs the catalog's own
  fallback vs `no-evidence` vs `disabled` all resolve to `insufficient`, but only the distinct
  reason lets a later evaluation attribute an observation instead of guessing.

## 2026-12-13 · 1591 (P2)

- **A green gate can hide a later phase.** `test-post-check` rules run only after the suite passes,
  so a pre-existing `every-export-has-tsdoc` violation on the base tree stayed invisible until the
  tests went green. When a gate flips from red-in-tests to red-in-rules, suspect a pre-existing
  defect rather than your own change.
- **Fixture servers must not inherit the ambient environment.** `env-var-hygiene` fails a test that
  reads `process.env`; a `spawnSync` without `env` already inherits what git needs.
- **Behavioral tests that spawn the real gate need a bound sized for load, not for a quiet box.**
  Measured 10s alone and ~40s inside the loaded suite; a 30s bound is a flake generator.

## 2026-12-13 — G84 batch wrap (1580, 1581, 1582, 1583, 1584, 1586, 1588)

### 1580 — SpurOp envelope, registry, receiver rendering
- Render typed input at the accept boundary, not in the drain: `A2aTaskService.send` writes
  `renderSpurOp(op)` into the ordinary inbox body, so every existing consumer (agent loop, CLI drain,
  replay) kept working and the op column became pure identity.
- A new inbox column follows the 1555 R10 precedent: guarded `alter table … add column` migration plus
  an `addColumnIfMissing` journal entry, and the ts-db mirror DDL stays untouched.
- Case-insensitive secret heuristics fire on filenames: the `sk-` key pattern matched
  `spur…for-task-and-…`; verify each hit before treating it as a credential.
- `Bun.Glob` exposes `match`, not `matches` (bun 1.4 typings).

### 1581 — allowlist, card skills, mutation fencing
- A typed rejection needs an order, not just a code: validate the envelope first, then the receiver's
  allowlist, then the mutation guard — otherwise a malformed op hears a misleading fencing reason.
- Deriving a work shape from a row class is cheaper than a second fencing rule; the existing
  `a2aMutationReason` + `writeFenced` pair already expressed it.
- `zod` v4 here needs both key and value schemas: `z.record(z.string(), …)`.

### 1582 — corpus-truth done
- Evaluate on read, never persist: the projection flips to `done` as soon as the corpus does, with no
  writer and no schema.
- "Fails closed" has to be structural: a missing reader, a throwing reader and an absent dependency
  bundle all yield not-done by construction rather than by an extra branch.

### 1583 — GTD and stage dispatch migration
- Byte-identical body rendering is what makes a transport migration safe: the member's view never
  changed while the inbox row became typed.
- The `sp-inbox-dao-owner` rule is real: a new reader in the workflow layer must go through
  `InboxService`, not `InboxDao`.
- A stage op stays local: `stage.run` is internal and still refused by the inbound HTTP route.

### 1584 — fleet as the agent.run default
- Put a default where config and caller vars meet (the run-ops seam), not inside surface selection:
  one merge line, no stage changes, and the caller keeps precedence by spread order.
- Re-entrancy guards read identity, not intent: `SPUR_SPEC_ID` is what tells "already a member" apart
  from "a project that wants the fleet".
- `env-var-hygiene` forbids `process.env` outside the accessor, including in tests.

### 1586 — reviewer eligibility before lane claim
- A gate that is locally correct can deadlock a fleet: gating P0/P1 lanes on a reviewer that a fleet
  never declared stopped every lane dispatch in the 1555 suite. Scope a new hold to the configuration
  that can satisfy it.
- Lane-mode tests need a real git repo with one commit, or `git worktree add` fails before the
  assertion under test.

### 1588 — auth posture documentation
- Documentation claims age silently: the transport satellite asserted a config-load failure that the
  schema contradicts. Read the loader before restating its rule.
- A docs criterion's evidence type is `command` (the grep that shows the text), not `static-ref`;
  certification refuses a behavior-shaped AC with only a static reference.

### Batch-level
- The coverage-instrumented 8-file `packages/app` composition fails 1555's landing-gate case on every
  run with a different symptom (20 s timeout, deleted temp cwd, missing integration row) while the same
  command without `--coverage` and the same file alone both pass. Pre-existing test-isolation hazard;
  it exhausted the per-task gate retries for 1581, 1583 and 1586, which were then certified through the
  documented A5 recovery and recorded as run-failed-recovered.
- `proto trust <worktree>/.prototools` is required before the `cog` commit hook runs in a fresh
  worktree; `bun install --ignore-scripts` is how a worktree gets its own node_modules.

## 2026-12-14 · 1592 (A372)

- **Per-row consent is a real gate, not a formality.** The design gate approves the feature; ADR-051
  still requires each changed public-surface row to be granted separately. Ask one brief per row and
  record the operator's words, dated, in both the governance row and the plan.
- **Check a task's factual premise before restating it.** 1592's R13 said "no workflow YAML calls the
  hot plumbing verbs"; `task-pipeline.yaml` calls `task verdict` and `task record` as `command.gate`
  args. Recording the audited fact (and pointing at the visibility task) was more useful than
  copying the claim.

## 2026-12-14 · 1593 / 1594 / 1595 (A372)

- **Visibility changes ripple wider than the verb.** Hiding or unhiding a verb touches: the commander
  flag, `docs/help/cmd_*.md` (apps/cli parity), `docs/help2/*.md` (plugin parity),
  `docs/help/spur-cli-matrix.md` — which carries the "Verb count" row **twice**, top and bottom —
  the hand-owned rows of `plugins/sp/skills/spur-cli/references/*.md` (they carry a
  `*Plumbing (hidden).*` prefix), and the generated inventory regions. Regenerate with
  `bun scripts/spur-dev.ts reference-inventory`; never hand-edit generated regions.
- **Revealing a verb exposes its undocumented flags.** `task verdict --fallback-answer` was invisible
  to the parity gate only because the verb was hidden; the moment it became visible, docs/help2
  required the row. Budget for one doc row per undocumented flag of an unhidden verb.
- **A test that pins the kept-visible list must move with the consent record.** `surface-visibility`
  and `command-surface` both encode visibility; updating one and not the other leaves a red test
  whose message looks like a product bug.

## 2026-12-14 · 1596 (A372)

- **Per-verb reference prose lives in generated regions.** The slimming target for the spur-cli skill
  is owned by `scripts/commands/reference-inventory.ts`; hand-editing it is an anti-pattern. A task
  asking to "rewrite the prose into pointers" can only add pointers in hand-owned space until the
  generator changes.
- **Insert into reference files by an explicit noun→file map.** A first pass keyed on the noun string
  matched only the singular/plural-coincident files (`decision`, `agent`, `self`, `builder`) and
  silently skipped the rest; the `wc -l` before/after check caught it.

## 2026-12-14 · 1592–1596 (process)

- **Deferred lanes cannot certify through the typed path.** On a `deferred` (light-tier) gate the
  attempt manifest holds only `gate:missing` (`readReceipt` requires a reusable full-tier receipt),
  so the review certifies through the Markdown input. Recorded as a P2 finding in all five reviews;
  the fix belongs to the verdict surface.

**Doc drift repaired (docs/design only, 2 files):**

- `docs/design/history-cli-contracts.md:259` — live pin claim `^0.5.19` contradicted `package.json:37` (`0.9.3`) → now points at `workspaces.catalog`; `updated_at` → 2026-12-14. The epoch label `(importer 0.5.19)` kept as a historical claim (§6.5).
- `docs/design/history-data-processing.md:156` — "installed importer (`0.5.19`)" contradicted installed `node_modules` `0.9.3` → version literal dropped; `updated_at` → 2026-12-14.

**Zero-delta checks:** no `started_at` statement in `docs/00_ADR.md`, `03_ARCHITECTURE.md`, `04_DESIGN.md`; no ADR trigger (T1 not justified — engine bugfix restoring an existing contract); no 03/04 surface change. Task 1599's new `started_at` contract is not in the pinned `0.9.3`, so no satellite sentence added — the trigger is the pin bump in task 1600.

Scope: `git status` shows only the two `docs/design/` files from me (features/tasks6 changes were pre-existing pipeline writes).

Skipped: no `spur-check` / doc-contract command run — the edit is two prose sentences with no code surface. Risk: the `started_at` contract sentence must be added to `history-cli-contracts.md` when 1600 bumps the pin, or the satellite will describe 0.9.3 behavior against a 0.9.4 engine.

# Wrap-up learnings — tasks 1599 (feature E21)

## 2026-12-14 · 1599 — Importer sets tool-call started_at from the issuing message timestamp

- **Fix released engines at the engine, not in Spur.** AGENTS.md says reusable engines are released `@gobing-ai/ts-*` packages: the fix landed in `ts-libs/packages/llm-jsonl-importer` (commit `14afaad2`), not as a Spur-side workaround.
- **Enumerate all mapper sites before editing.** The original site list named four tool-call records; grepping `started_at: undefined` in `mappers.ts` found six (`claudeSplit`, `piSplit`, `ompSplit`, `codexSplit`, `agySplit`, `dshSplit`). A partial site list understates the change — derive it from the code, and state per-source exclusions with a reason (grok `tool_call_update` completion records, gemini's single `started_at = completed_at = timestamp`) so nobody re-adds them.
- **Never stamp a completion record with the message timestamp.** Doing so would label the completion time as the start; sources that already carry one honest bound stay untouched.
- **Keep an update op additive.** `toolCallDurationUpdateOp` went from overwriting `started_at` to `started_at = COALESCE(?, started_at)`, so a wall-time attach keeps the mapper's start, native pi `toolMetadata` bounds (non-null) still win, fallback rows keep both bounds, and wall-time rows keep `completed_at` NULL. One SQL change carried the whole rule.
- **Update the frozen-contract comment with the behavior change.** `src/importer.ts:55-80` documents the row-time contract; a mapper/DAO change that contradicts it is drift inside the engine.
- **Measure blast radius before assigning priority.** Checking shipped readers first (`forensic-query.ts` already uses `COALESCE(tc.started_at, m.ts)`; the tool 5m rollup buckets by message) turned an "every tool call has no start time" bug into a raw-column contract gap at P3 — no user-visible wrong answer shipped.
- **Local DB counts make the case concrete.** Per-source NULL counts (claude 70,253 / codex 99,749 / agy 193,487 / pi 298,063 / omp 50,383 / deepseek 130) sized the backfill and later became task 1600's scope.
- **Release stays operator-run.** Lockstep publish is `bun run bump-ver <x.y.z> --push` (`ts-libs/AGENTS.md:52`, `docs/PACKAGE_RELEASE.md`); the task ends at a release-ready commit with a root `CHANGELOG.md` entry naming the contract change, and the pin bump + backfill is a separate task (1600).
- **Docs follow the pin, not the upstream commit.** `docs/design/history-cli-contracts.md` and `docs/design/history-data-processing.md` had hard-coded catalog/installed importer versions (`^0.5.19`) while `package.json:37` and `node_modules` were at `0.9.3`. Replaced the live-version literals with a pointer to `package.json` `workspaces.catalog` so the claim cannot re-stale on the next bump; the epoch label `(importer 0.5.19)` stays as a historical claim.
- **Do not document an unreleased importer behavior as current.** The new `started_at` contract is not in the pinned `0.9.3`; the owning satellite sentence lands with the pin bump in 1600. §6.5 separates proposed from current behavior — write it when the shipped pin changes.
- **Verification lived in the sibling repo:** `(cd packages/llm-jsonl-importer && bun test)` → 424 pass; `(cd ts-libs && bun run spur-check)` → 3311 pass. The Spur worktree diff for this task was task-file-only, so the light gate tier ran here.

**Drift audit (task 1601, feature B82, surface = canonical agent roster)**

Detection run: `cli-contracts.md` roster diffed against installed `node_modules/@gobing-ai/ts-ai-runner/dist/agents/shims.js:648` `DISPLAY_ORDER` (14 ids, exact order match); `04_DESIGN.md` satellite link check (0 missing); rosters grepped across `00`/`03`/`04`/`design/`; `taskActionChannelSchema` (`packages/contracts/src/task.ts:106`) vs `planning-workflow-contracts.md:558` (match).

Findings repaired (§7.2, docs/design only):
- `docs/design/agent-doctor-inspection-surface.md:15` — said "implementation pending (feature B4)"; B4 + 0681–0684 are done and `cli-contracts.md:670+` documents the shipped surface. Now says implemented, links the live contract, and labels the body as the pre-B4 record. `updated_at` → 2026-12-14.
- `docs/design/dsh-agent-integration.md:19` — "the other ten agents" (count drifted with 14 canonical ids). Now "the other wrapped agents". `updated_at` → 2026-12-14.

No edit needed: `docs/04_DESIGN.md` (pointers unchanged — §4.5), `docs/00_ADR.md` / `docs/03_ARCHITECTURE.md` (no agent roster facts), `docs/design/cli-contracts.md` (already synced by the task), `session-pinned-dispatch.md:112` "all 11 rows verified 2026-09-18" (dated history, names upstream as SSOT). Did not touch the absent 04 row for a superseded satellite. `git status --short` = those two `docs/design/*` files only.

Learnings artifact written: `.spur/run/12462397-9877-41f2-860f-916cf254cff0-wrapup-learnings.md`.

Skipped: repository-wide drift sweep and any doc gate (no code changed; edits are two satellites). Risk: other feature satellites may carry similar stale "implementation pending" Status lines — only the B4 one was checked.

# Wrap-up learnings — 2026-12-14

## 1601 — Enable spur agent to use gemini-api and fx drivers (feature B82)

### Conventions

- Spur owns no agent-id list: `AgentName` / `isAgentName` / `resolveAgentName` and `DISPLAY_ORDER` come from `@gobing-ai/ts-ai-runner`. A new runner shim appears in `spur agent run`, `spur agent list` and `spur agent doctor` with zero `agent-service.ts` changes. Add local tables only where the agent genuinely participates (importer source, MCP config format, host-ancestor detection).
- Any prose copy of the canonical agent list must match `DISPLAY_ORDER` exactly, in order. The four places that carry it: `apps/cli/schemas/spur-config.schema.json` (`agent` description), `config/config.global.yaml`, `config/config.example.yaml`, `docs/design/cli-contracts.md` (§ `spur agent list`). `apps/cli/config/` is generated — regenerate with `bun run --filter @gobing-ai/spur build:bundle`, never hand-edit.
- Aliases resolve to a canonical id (`gemini-api-cli` → `gemini-api`, `antigravity` → `antigravity-cli`); document the alias next to the canonical roster, not as a separate agent.
- A reusable engine is the SSOT: when behaviour belongs upstream, bump the pinned catalog entry and prove it in Spur; do not re-implement or link the upstream repo locally (a `file:`/link install makes the lockfile unreproducible).

### Errors fixed / gotchas

- `spur-config.schema.json`'s `agent` field is a free string, not an enum — adding an agent there is a description-text edit only, never a schema constraint.
- Out-of-scope tables deliberately left alone: history importer sources, Board `AGENT_CATALOG`, `agent-mcp-readiness.ts`, `apps/web` integrations helpers, `run-session-observer.ts`, `process-identity.ts`. An agent with no importer source still needs no entry (same as `hermes`).
- `package.json` still carries a `patchedDependencies` entry for `ts-ai-runner@0.9.1` that no longer resolves; leave it unless `bun install --frozen-lockfile` warns.
- Check the installed runner version before planning a bump: the catalog pin was already `0.9.3` on the base ref, so R1 collapsed to verification only.
- The `history --source` list and `Partial<Record<AgentName, …>>` maps are not authoritative agent rosters — citing them for an agent-enablement task is wrong.

### Patterns (verification seam)

- Doctor proof: `apps/cli/tests/commands/agent/doctor.test.ts` drives `main()` against a no-executor project, with `_resetAgentServiceShimsForTest()` in `beforeEach` and the 30s `slowTest`; assert on agent ids only. Asserting installed/auth state makes the test host-dependent.
- Alias proof: `apps/cli/tests/commands/agent/run.test.ts` exercises the resolve path in `run.ts` with a mocked runner — never spawn the real binary.
- Proving an alias resolves needs only the selector path, not a full run.

### Documentation drift found at wrap-up (§7.2 repairs, docs/design only)

- `docs/design/agent-doctor-inspection-surface.md` still read "Accepted design; implementation pending (feature B4)" while B4 and 0681–0684 were done and `cli-contracts.md` documented the shipped columns/flags/cache. Lesson: a feature satellite's Status line goes stale as soon as its tasks close — check it against `spur feature show` and the owning `04` satellite, then repoint to the current contract and mark the body as the pre-change record.
- `docs/design/dsh-agent-integration.md` said "the other ten agents" — a hard-coded roster count drifts on every new shim. Write "the other wrapped agents" instead of a count.
Drift repaired for task 1597 — three satellite projections corrected, no ADR (no boundary changed), no `04` index edit (pointers unchanged; absent rows left absent), zero corpus writes.

| Finding | Code says | Doc said | Repair |
| --- | --- | --- | --- |
| `docs/design/planning-record-contracts.md:73` | runtime gate is Zod `taskBatchItemSchema` (`template: z.enum(TASK_VARIANTS)`); `apps/cli/schemas/task-batch.schema.json`'s `items.properties.template.enum` is the 6-variant enum, parity-pinned at `packages/app/tests/workflow/idea-pipeline-definition.test.ts:663` | "validated against `apps/cli/schemas/task-batch.schema.json`" | names the Zod gate, the `[<index>.<field>]` error shape, and the JSON schema as the parity-pinned editor/CI copy |
| `docs/design/planning-command-contracts.md:199` | same gate | "the `task-batch.schema.json` gate" | "the `spur task batch-create` schema gate" |
| `docs/design/e2e-workflow-for-system-development.md:222-223` | `config/workflows/idea-pipeline.yaml:346,351,385` keeps the failed `--json` capture at `<runId>-idea-batch-create-error.json`, decompose prompt reads it | capture behavior absent | both stage rows updated; `updated_at` → 2026-12-14 on all three |

Checks: `apps/cli/tests/consistency.test.ts` 3 pass; `packages/app/tests/workflow/idea-pipeline-definition.test.ts` 41 pass incl. the 1597 R1/R3 tests. `biome check` ignores `docs/**/*.md`, so no formatter gate exists for these edits.

Skipped: `docs/design/run-record-contract.md:187` (dated `ls .spur/run/` snapshot, not a live inventory) and `docs/00_ADR.md` / `docs/03_ARCHITECTURE.md` (no owned fact changed). Risk: the error artifact is only documented in the e2e stage table, not in a dedicated run-artifact contract.

## Learnings — wrap-up run 6577e798-367b-40ab-bfd5-0076e78a58f2

Captured for task WBS 1597 (`docs/tasks6/1597_align-task-batch-template-enum-with-task-variants-and-decomp.md`).

### 2026-12-14 — 1597 (Align task-batch template enum with TASK_VARIANTS and decomposition docs)

**Conventions**

- Task template variants are exactly six: `standard`, `feature-impl`, `issue`, `review`, `meta`, `brainstorm` (`TASK_VARIANTS` in `packages/domain/src/planning/schema.ts:124`). `standard` is the default when no feature is set; `feature-impl` when `--feature` is set. The variant `default` does **not** exist anywhere.
- `spur task batch-create` validates each item with the Zod `taskBatchItemSchema` (`template: z.enum(TASK_VARIANTS)`), not the JSON schema. `apps/cli/schemas/task-batch.schema.json` is a hand-authored editor/CI shape copy: keep its per-field agent-guidance descriptions, and pin it to Zod with a parity test (enum order + `items.properties` key set) rather than generating it from Zod. Decision recorded in the task Q&A (2026-12-14).
- Parity test placement: `packages/app/tests/workflow/idea-pipeline-definition.test.ts` — `packages/app` can import `TASK_VARIANTS` / `taskBatchItemSchema` from `@gobing-ai/spur-domain`; `apps/cli` has no direct domain dependency and already reads the JSON schema through `packages/app`.
- `config/workflows/@gobing-ai/spur/schemas/` is a gitignored leftover (`.gitignore:218`, dated Sep 4) that nothing reads — not a third schema source. `$schema` specifiers resolve through the `./schemas/*` package export to `apps/cli/schemas/`.
- Run-scoped workflow failure artifacts: a failed `batch-create-run` moves its `--json` capture to `.spur/run/<runId>-idea-batch-create-error.json` (`$P-error.json`) instead of deleting it; decompose's onEnter cleanup deliberately does not list it, so the retry survives; the next success removes it; the decompose `agent.run` prompt declares it under `inputs:` and tells the retry to read it and fix the named items.

**Errors fixed and patterns that caught them**

- Lost-round failure mode: `batch-create-run` captured the CLI `--json` output to a tmp file, then on failure ran `rm -f "$P-result.json.tmp"` before writing `.failed`; decompose's onEnter then deleted the batch file, so the retry had neither input nor error. The run recorded only a `.failed` sentinel and one decompose round was lost silently. Fix pattern: retain the error envelope (it names item index, field and allowed values), drop everything else.
- Do not keep the rejected batch file as well: a second stale artifact confuses the retry about which file is its own output (task Q&A decision). The error alone is enough to regenerate.
- Drift class: a hand-copied JSON schema sitting next to a Zod enum, plus docs (`spec-decomposition/references/decomposition.md:175,579`, `spur-dev/references/gate-checklists.md:59`) that invented `default`. When adding or renaming a `TASK_VARIANTS` member, touch the JSON schema enum, both plugin reference lists, and any satellite naming the validation gate.
- Documentation claims that mislead: `docs/design/planning-record-contracts.md` said batch-create is "validated against `apps/cli/schemas/task-batch.schema.json`" — the JSON schema is the editor/CI copy, the Zod schema is the gate.

**Doc-evolve repair (this wrap-up, docs/design only — no ADR, no 04 index change)**

- T1 not applicable: no architecture boundary or invariant changed — an existing gate got a parity pin, and error retention stayed inside one shell action that already owned `$P`.
- Repaired projections, `updated_at` bumped to 2026-12-14 on each: `docs/design/planning-record-contracts.md:73` (names Zod `taskBatchItemSchema` as the runtime gate, JSON schema as parity-pinned editor/CI copy), `docs/design/planning-command-contracts.md:199` ("the `spur task batch-create` schema gate"), `docs/design/e2e-workflow-for-system-development.md:222-223` (decompose prompt names the error file; failed attempt keeps `idea-batch-create-error.json`, cleared on success).
- Deliberately untouched: `docs/04_DESIGN.md` (satellite rows and pointers unchanged; absent rows for superseded satellites stay absent) and `docs/design/run-record-contract.md:187` (a dated `ls .spur/run/` snapshot, not a live inventory); `docs/design/rd3-migration-design.md` keeps its historical claims.

**Checks run**

- `(cd apps/cli && bun test tests/consistency.test.ts)` → 3 pass (the only doc-adjacent gate; `biome check` ignores `docs/**/*.md`).
- `(cd packages/app && bun test tests/workflow/idea-pipeline-definition.test.ts)` → 41 pass, 0 fail, including `task-batch.schema.json template enum and item keys match the Zod source of truth (1597 R1)` and `batch-create-run keeps the CLI error for the next decompose attempt (1597 R3)`.
