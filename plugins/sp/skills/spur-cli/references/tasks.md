---
name: spur-cli-tasks
description: "spur-cli noun reference: operate `spur task` as the project's task-file CLI — create tasks (with template variants), edit sections, drive the status lifecycle, record pipeline verdicts, derive verdicts, query the four-layer readiness matrix via `check --json`, and re-scan the corpus. The committed-corpus side of the planning layer that the spine orchestrates against."
see_also:
  - spur-cli
---

# spur task — the task-file CLI

## MCP tools → CLI fallback

Prefer the `sp_*` tool when the harness exposes it; otherwise run the CLI verb — the result
shapes match. Mapping SSOT: [mcp-tools.md](mcp-tools.md).

| Tool | CLI fallback |
| --- | --- |
| `sp_task_show` (MCP) | CLI fallback: `spur task show <wbs>` |
| `sp_task_list` (MCP) | CLI fallback: `spur task list` |
| `sp_task_create` (MCP) | CLI fallback: `spur task create <title>` |
| `sp_task_update` (MCP) | CLI fallback: `spur task update <wbs> [status]` |
| `sp_task_transition` (MCP) | CLI fallback: `spur task update <wbs> [status]` |
| `sp_task_check` (MCP) | CLI fallback: `spur task check [wbs]` |
| `sp_task_sections` (MCP) | CLI fallback: `spur task sections <wbs> <op> [name]` |
| `sp_task_deps` (MCP) | CLI fallback: `spur task deps <wbs> <op> [values…]` |
| `sp_task_preflight` (MCP) | CLI fallback: `spur task preflight [wbs]` |
| `sp_task_batch_plan` (MCP) | CLI fallback: `spur task batch-plan <mode>` |


`spur task` is the CLI for the **task corpus** — the markdown task files under `docs/tasks/` (DD-08).
Each verb is deterministic and machine-gated: WBS allocation is race-safe, section edits are
file-wins, `record` writes pipeline verdicts mechanically, and `check` is the four-layer readiness
matrix the rest of the planning layer reads.

This is a **companion reference**, not an orchestrator. It documents *what each verb is and how to
use it well*. The end-to-end planning + execution loop (intake → feature → decomposition →
pipeline run) lives in **`sp:spur-dev`** — do not reimplement that loop here. When you need to
*drive* a task through its lifecycle, reach for `sp:spur-dev`; when you need to know *which verb
does what*, this skill.

## WBS lookup fast path

Start from the WBS, not the corpus layout:

```bash
spur task show <wbs> --json  # {wbs, name, status, frontmatter, content, filePath}; priority etc. under .frontmatter
spur task get  <wbs> --json  # alias of `show` — same output, no separate code path
spur task path <wbs> --json  # absolute path only
```

Sectioned and summary reads (task 1325) stay on the same resolution path — see
[Sectioned and summary reads](#sectioned-and-summary-reads-task-1325).

Do not search `docs/tasks*` or guess `--folder` to locate a known WBS. `show` is the default when an
agent needs to read a task; use `path` only when another filesystem command needs the absolute path.
Both commands resolve across configured task folders. Add `--folder` only when deliberately limiting
the lookup to one non-default corpus. Capture `show` once per run and reuse its response instead of
re-reading or re-tokenizing the task.

## Sectioned and summary reads (task 1325)

`show` can return part of a task instead of the whole body — useful when an agent only needs one
section or an index:

- **`--section <name>`** (repeatable) and **`--sections "A,B"`** (CSV) return only the named
  sections. Each entry carries `name`, `headingLine`, `byteCount` (Buffer bytes, multi-byte aware),
  and `content` — the section byte-exact as it sits in the file (heading line through the line
  before the next heading), suitable for exact `--from-file`-style reuse. Frontmatter metadata and
  `filePath` ride along; `totalBytes` is the whole file's byte size. Sections return in **file
  order**, duplicates collapse. Unknown names exit `3` (same channel as `sections list`) and name
  the valid sections.
- **`--summary`** returns the full section index (`name`/`headingLine`/`byteCount` per section plus
  `totalBytes`) with **no** `content` fields — the cheap table-of-contents probe. `--summary` cannot
  be combined with `--section`/`--sections` (exit `2`).

```bash
spur task show 1325 --section Plan --json           # one section, byte-exact
spur task show 1325 --section Plan --section Q&A    # repeatable, file order
spur task show 1325 --sections "Plan,History" --json
spur task show 1325 --summary --json                # index only, no bodies
```

## Write-time size advisory (task 1325)

`create` and `batch-create` (and the service-level `updateBody` write path) report the written
file's size against the precheck budget at write time: a task at or over the R-item /
prose-paragraph threshold gets a `Task has N R-items (max 10)`-style advisory in the write
result's `warnings[]`. The advisory **never blocks the write** — it is the authoring-time early
warning that `task check --precheck` enforces as a gate later. Rendering: single `create`
surfaces top-level `warnings` in `--json` and prints each advisory bare to stderr in human
mode; `batch-create` surfaces per-child `warnings` rows (`[{"wbs", "warnings"}]`, present only
when non-empty) in `--json` and prints `<wbs>: <warning>` lines to stderr in human mode;
`update --section` section writes carried this advisory already.

When an advisory fires, split the task instead of growing it: decompose into smaller tasks before
pipeline execution (execution-workflow.md, "Split oversized tasks before pipeline execution").
`create --requirements/--plan` and `batch-create` body fields exist to author the split tasks'
content up front — not to accumulate more into one oversized task.

## Verb map

<!-- generated:inventory:noun:task -->
| Verb | Purpose | Key flags |
| --- | --- | --- |
| `batch-create` | — | `--agent` `--file` `--folder` `--json` `--json-envelope` `--skip-ready` |
| `batch-plan` | Batch plan projection (JSON on stdout): waves --tasks <file> {wbs,name}[] → { waves } (A Prepare batch, B..Y tasks, Z report) order --tasks <file> [--concurrency n] {wbs,dependencies?,files?}[] → { order, waves, cycle, overlaps, mode, reason } Exit: 0 success, 1 unreadable/invalid input, 2 usage error. | `--concurrency` `--tasks` |
| `batch-plan-children` | *Plumbing (hidden).* Task-row phase digits (JSON on stdout) from a `spur workflow show --format todo --json` payload or a bare plan array. Exit: 0 success, 1 unreadable/invalid input, 2 usage error. | `--letter` `--plan` |
| `check` | — | `--as` `--corpus` `--fix` `--folder` `--json` `--json-envelope` `--precheck` `--since` `--strict` `--strict-core` |
| `create` | — | `--agent` `--allow-duplicate-name` `--dedupe-within` `--feature` `--folder` `--json` `--json-envelope` `--no-reopen` `--parent` `--plan` `--requirements` `--skip-ready` `--template` |
| `deps` | Mutate the `dependencies[]` array on an existing task. Operations: set <wbs...> — replace the array with the given WBS values add <wbs...> — append the given values (deduped) remove <wbs...> — drop the given values clear — empty the array Validation: WBS format, existence, self-edge, duplicates, cycle detection, and the ADR-137 freeze (a new edge onto a `deprecated` task is refused) all run BEFORE any write (atomic — R2). Exit codes: 0 success, 1 generic error, 2 usage error, 3 validation error. | `--folder` `--json` `--json-envelope` |
| `diffstat` | *Plumbing (hidden).* Diff the working tree against the run base .spur/run/<wbs>-base.sha and write .spur/run/<wbs>-diffstat.json {files, insertions, deletions, paths, sensitive}. Fail safe: a missing or malformed base or a failing git call writes sensitive:true and exits 0. Exit codes: 0 written, 1 stdout redirected onto the artifact. | — |
| `gate` | Run one quality-gate mode for <wbs>, writing .spur/run/<wbs>-test-gate.{log,findings,status,attempt}: run full tier: qualityGateCmd, retried and bounded; writes a check receipt keyed by the git tree it captures recheck full tier, skipping the receipt preconditions light changed-scope tier (lint-changed on changed files, typecheck-changed and test-changed per touched workspace) deferred light tier with a DEFERRED/FAIL status token (feature-level gate pending) status print the {reuse, reason} receipt verdict and exit 0 Inputs come from the env (qualityGateCmd, gateProbeCmd, runId); the flags override them. The receipt key is the gate's own git tree hash (corpus paths excluded) — it is computed, never supplied. Exit codes: 0 PASS/DEFERRED/status, 1 FAIL, 2 usage error. | `--cmd` `--probe-cmd` `--run-id` |
| `list` | — | `--feature` `--folder` `--json` `--json-envelope` `--parent` `--phase` `--status` |
| `migrate` | *Plumbing (hidden).* — | `--dry-run` `--folder` `--json` `--json-envelope` |
| `path` | — | `--folder` `--json` `--json-envelope` |
| `preflight` | Read-only admission decision for one task (the batch driver runs it before a launch). Status and dependencies come from the task corpus unless --status / --deps / --dep-status are given. spur task preflight 0101 TABLE A STOP evaluation (run \| skip <code>) spur task preflight 0101 --operation verify quick command-aware readiness spur task preflight 0101 --recovery one-shot /sp:dev-* recovery hop spur task preflight --classify-feature '<json>' split feature findings into aborting / non-aborting Exit: 0 = run (or recovery hint printed); 2 = skip; 1 = usage or an aborting classification. | `--classify-feature` `--dep-status` `--deps` `--filtered-count` `--folder` `--force` `--json` `--operation` `--present-sections` `--recovery` `--required-sections` `--status` |
| `record` | — | `--folder` `--json` `--json-envelope` `--no-lifecycle` `--solution-from-diff` `--transition` `--verdict-file` |
| `refresh` | — | `--folder` `--json` `--json-envelope` |
| `refresh-roster` | *Plumbing (hidden).* — | `--folder` `--json` `--json-envelope` |
| `resolve` | — | `--folder` `--json` `--json-envelope` `--strict` |
| `review-evidence` | *Plumbing (hidden).* — | `--folder` `--json` `--run` |
| `run-link` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--run-id` `--source` |
| `scaffold-tests` | *Plumbing (hidden).* — | `--file` `--folder` `--json` `--json-envelope` |
| `sections` | CLI-safe mutation of canonical task sections. Operations: init — add every required section for the task's current status that is not already present (idempotent) add <name> — add a single canonical section (rejects unknown/forbidden; idempotent if already present) list — read-only: resolve the matrix entry for variant + status and return required/optional/forbidden, present, missing Section names are validated against TASK_CANONICAL_SECTIONS (closed-world) and against the variant/status matrix entry. Universal sections (History, References, Notes) are always allowed. All writes go through the existing planning-write-service.updateSection pipeline — phantom-section guards, atomic writes, history, and timestamps are inherited. Exit codes: 0 success, 1 generic error, 2 usage error, 3 validation error. | `--folder` `--json` `--json-envelope` |
| `show` | — | `--folder` `--json` `--json-envelope` `--section` `--sections` `--summary` |
| `update` | — | `--ac-altitude` `--ac-numbering` `--add-tag` `--append` `--assignee` `--estimate-hours` `--feature` `--folder` `--force-done` `--from-file` `--json` `--json-envelope` `--no-lifecycle` `--no-reopen` `--priority` `--provenance-bypass` `--reason` `--remove-tag` `--section` `--verdict-dir` |
| `verdict` | — | `--fallback-answer` `--folder` `--from-answer` `--json` `--json-envelope` |
| `verifyall-aggregate` | *Plumbing (hidden).* Reads a JSON array of per-task outcomes ({wbs,outcome}) and emits the batch verdict with NOT-STARTED tasks excluded from the rollup. Replaces agent-discretion rollup prose (dev-operations.md §3a) with deterministic code (task 0341). | `--from-file` `--json` `--json-envelope` |
| `wrapup` | *Plumbing (hidden).* Deterministic wrapup-pipeline steps; each writes its .spur/run/<runId>-* artifact. Exit 1 = validation failure or mis-invocation (empty run id), 2 = unknown op. resolve validate + dedupe the task list and resolve each task route-reason write the route reason from the capture, mode and drift probe metrics append one .spur/memory/wrapup-metrics.jsonl row per task doc-sync-snapshot record the working listing at doc-sync entry doc-sync-scope fail on doc-sync writes outside docs/** (minus the corpus) doc-supersession re-run the supersession pin after doc-sync drift-probe classify doc-ownership drift and project mode=fast when clean Flags override the workflow env names: __runId, tasks, mode, spurBin. | `--mode` `--run-id` `--spur-bin` `--tasks` |
<!-- /generated:inventory:noun:task -->

Use only the flags listed for the selected verb. `batch-plan` emits JSON without `--json`;
`wrapup`, `gate` and `diffstat` use their operation-specific stdout/artifact contracts.
`run-link` and `verifyall-aggregate` accept `--json` but no `--folder`. Do not append shared flags to every command.
General exit codes are `0` success, `1` error, `2` invalid usage; consult the operation contract
for soft gate modes and specialized refusal codes.

## Creating tasks

```bash
spur task create "Add email validation" --feature H2 --parent 0040
```

- **`--feature <id>`** wires traceability: it derives the task's `Background` from the feature's `Goal`
  and records `feature_id` in frontmatter (L4 traceability reads this edge). The parent feature's
  status is checked before any write: `done`/`cancelled` is rejected with the status plus up to three
  `active` sibling ids, and `verifying` is reopened to `active` through the guarded feature transition
  (`featureReopened` in `--json`); `--no-reopen` suppresses only that reopen.
- **`--parent <wbs>`** groups the new task under a parent WBS for sub-task decomposition.
- **`--template <variant>`** selects the section-matrix variant that shapes the new file's sections:
  `standard·feature-impl·issue·review·meta·brainstorm`. The default is **`feature-impl` when
  `--feature` is given, else `standard`**. An unknown variant is exit `2`.
- **Ready by default (ADR-109):** `create` and `batch-create` dispatch a model to prepare the new task
  to ready (refine → `task check --as todo` post-check → promotion to `todo`). Pass **`--skip-ready`**
  for a plain capture with no model dispatch; **`--agent <selector>`** picks the preparing agent.
  `--json` carries `readiness: { status: ready|skipped|failed, depth }`; a failed preparation exits `1`
  (`preparation-failed`) and keeps the task.

The same `--template` axis drives both *which sections the new file carries* (per the
Section-Status-Matrix) and *its creation status*: a spec'd task (a `--feature` link, or a batch item
with `background`/`requirements`) is created at **`todo`**; a bare capture is created at **`backlog`**.
See [tasks/verbs.md](tasks/verbs.md) for the variant detail.
- **Dedup guard (default-on)** — when `--feature <id>` is set, the CLI refuses creation if an
  existing task under the same feature has an identical (case-insensitive) title created within the
  last **300 seconds** (5 min). This prevents the orphan-skeleton + re-create pattern: an agent
  creates a task, loses context, then creates it again. The guard emits `duplicate-follow-up` with
  exit code `3` and names the existing WBS — reuse it.
  - **`--dedupe-within <seconds>`** overrides the default window (e.g. `--dedupe-within 60`).
  - **`--allow-duplicate-name`** disables the guard entirely (explicit override).
  - The guard applies to every create: feature-scoped tasks collide within the same
  feature; unscoped tasks (no `--feature`) collide with other unscoped tasks of the
  same title (their own collision scope).
  - With `--json`, a duplicate emits `{ ok: false, error: { code, message, existingWbs,
    existingName, attemptedName } }` for deterministic reuse.

```bash
# Default guard is on — second call within 5 min exits 3:
spur task create "Add email validation" --feature H2
spur task create "Add email validation" --feature H2  # → duplicate-follow-up, exit 3
# Narrow the window:
spur task create "Add email validation" --feature H2 --dedupe-within 60
# Override (creates anyway):
spur task create "Add email validation" --feature H2 --allow-duplicate-name
```

Many tasks at once (the decomposition output) go through `batch-create` with a JSON **array** file.
After child creation succeeds, the CLI refreshes each referenced parent roster and advances a parent
still at `todo` to `wip`; the JSON result includes `parentsWired[]` for these best-effort side
effects. Shape and gating live in `sp:spur-dev`'s decomposition reference.

## Editing a task: status vs. section vs. frontmatter

`update` is multi-mode. **The first positional after the WBS is a status; `--section` switches to
section-edit mode; `--feature`/`--priority` set a frontmatter scalar.** Status and `--section` are
mutually exclusive.

**Lifecycle transition** (positional status):

```bash
spur task update 0040 wip
```

Valid statuses are the canonical `TaskStatus` vocabulary — **`TASK_STATUSES` in
`packages/domain/src/planning/schema.ts` is the only list**, and the lifecycle engine enforces legal
transitions against the shipped `task-lifecycle` graph (the engine's bundled workflow, resolved per
project).
Operator-facing semantics (the freeze, its guards, the exempt write set) live in the design
satellite [`task-deprecated-status.md`](../../../../../docs/design/task-deprecated-status.md) — read it
there rather than restating the vocabulary. Two transitions are **guarded by `check`**:
`wip→testing` runs `spur task check <wbs> --as testing`, and `testing→done` runs
`spur task check <wbs> --as done` (F92 R3 — target-aware guards) — a failing
gate blocks the transition (§7.5).

**`deprecated` — frozen but retained (ADR-137).** Non-terminal: the record stays readable and
countable, but nothing new attaches to it and it never advances. Legal edges (from the shipped
graph): `backlog`, `todo`, `wip`, `testing`, `blocked` and `done` may move to `deprecated`, and it leaves only to `todo`
(un-deprecate, mandatory `History` entry) or `cancelled` (removed). Any other status write is
refused by the graph, and the refusal names the un-deprecate command.

Two guards carry the freeze past the graph: a **new** dependency edge onto a `deprecated` task is
refused (ready-set resolver and pipeline preflight), and a live dependent is reported by the
`L4.task-deprecated` warning. The freeze is prospective — an edge recorded before the deprecation is
reported, never rewritten.

Writes that stay **permitted** on a `deprecated` task (each edits the record rather than declaring
the work resumable): `spur task record` and verdict writes, and
`spur task update <wbs> --section <any>` — the section write lands and returns a freeze warning.

**`--no-lifecycle`** suppresses lifecycle workflow *run record* creation (use during pipeline-driven
transitions so nested lifecycle runs are not orphaned). **It is not a guard bypass** — the
`wip→testing` / `testing→done` `check` gates still run, evaluated inline when the FSM guard does not.
**Forced-done override** (`--force-done`, paired with `--reason`):

```bash
spur task update 0040 done --force-done --reason "verify PASS deferred; manual review confirmed"
spur task update 0040 done --force-done --reason "verify PASS deferred" --verdict-dir .spur/run/ci
```

- **`--force-done`** allows a `testing->done` transition even when the verify verdict is not PASS
  (0292); it records an override rather than silently bypassing the gate.
- **`--reason <text>`** is the rationale for the override, persisted as `done_reason` in frontmatter.
- **`--verdict-dir <path>`** sets the directory the lifecycle guard reads `<wbs>-verdict.json`
  artifacts from (default `.spur/run`) - useful when a pipeline writes verdicts to a non-default
  location.

**Section replace** (file-wins, crash-safe):

```bash
spur task update 0040 --section Review --from-file /tmp/review.md
```

- `--section` **requires** `--from-file` — there is no inline-body flag; the new body is always
  read from a file (this is what makes edits crash-safe and reviewable). Exit `2` otherwise.
- Section names match the DD-08 task headings: `Background`, `Acceptance Criteria`, `Plan`,
  `Solution`, `Testing`, `Review`, `References`, `History`.
- Valid section names without a failed write: `spur task sections <wbs> list` (the same
  pointer `task update --help` carries).
- The write replaces the **whole** named section body; assemble the full section in the temp file
  first, then point `--from-file` at it.

**Frontmatter set** (the only post-create path to scalar fields, allow-listed to
`feature_id`/`parent_wbs`/`priority`, plus the two AC controls below):

```bash
spur task update 0040 --feature H2
spur task update 0040 --priority P1
```

### AC altitude — `--ac-altitude` (task 0818 R5)

`--ac-altitude` and `--ac-numbering` are **independent** controls that are easy to confuse:

| Flag | Controls | Default | `task-local` means |
| --- | --- | --- | --- |
| `--ac-altitude <graduating\|task-local>` | DD-09 **feature-AC subset** rule (task scenarios ⊆ linked feature AC) | `graduating` | the task's scenarios are deliberately **not** feature ship criteria — skip the subset rule |
| `--ac-numbering <task-local>` | **Requirements↔AC coverage** inside the task | off | opt the task into the R-to-AC coverage check |

Setting one says nothing about the other: a `task-local`-altitude task can still be under full
R-to-AC coverage, and usually should be.

**The standing pattern for an issue or fix-batch task.** Link it to the feature it substantively
belongs to — do not leave it orphaned and do not relink unrelated corpus to silence a diagnostic.
Then, *only* when its regression scenarios intentionally do not represent that feature's ship
criteria, declare `--ac-altitude task-local` and record the rationale in the task body (Background
or Design), so the choice is auditable rather than inferred:

```bash
# source-local CLI (before `bun link`, or when pinning to this checkout).
# One frontmatter flag per call: `update` applies a single field, so a second
# frontmatter flag in the same invocation is silently ignored.
bun run apps/cli/src/index.ts task update 0818 --feature D6 --json
bun run apps/cli/src/index.ts task update 0818 --ac-altitude task-local --json
```

`graduating` stays the default, and DD-09 stays enforced for every graduating task — this flag
expresses a real altitude distinction, not a gate escape hatch. Ordinary orphan warnings are
unchanged, and no checker policy changes.

The section-write-then-replace pattern is the workflow agents use to fill in `Plan` / `Solution` /
`Testing` / `Review` during a run. See
[tasks/section-editing.md](tasks/section-editing.md) for the full recipe. For pipeline
output specifically, prefer **`record`** for `Testing` (below) over hand-assembling section files; `Review` is authored by the review coordinator (`/sp:dev-review`), not hand-filled.

## Recording pipeline results — `record`

`spur task record <wbs>` writes the `Testing` section **from a verify verdict artifact** (the
deterministic Testing writer — F92 0593 R1) and backfills `Review` **only when the section is
bare** (standalone compatibility fallback; never overwrites authored Review), so the pipeline's
record step is one CLI call instead of awk/sed/jq plumbing:

```bash
spur task record 0040 --transition testing
spur task record 0040 --verdict-file .spur/run/0040-verdict.json --solution-from-diff --transition testing
```

- Reads the verdict JSON (default `.spur/run/<wbs>-verdict.json`); renders `Testing` as a
  per-requirement table and, when the `Review` section is bare, backfills a P1–P4 findings table.
  A missing/malformed verdict degrades to an `UNKNOWN` verdict — it never throws.
- **`--solution-from-diff`** backfills `Solution` from `git diff -U0` hunk headers **only when the
  Solution section is still bare** — a safety net, not an overwrite.
- **`--transition <status>`** optionally advances the lifecycle after writing (e.g. `testing`).
  `--transition done` is a **guarded** completion path: it requires a PASS verdict, auto-walks
  `wip → testing → done`, and auto-creates the pipeline run-link (0436 R4); a non-PASS verdict to
  `done` errors instead of transitioning, and the normal done gates still apply (0108).

The verdict shape (`wbs`, `verdict`, `requirements[]`, `checks[]`) and the rendered tables are
documented in [tasks/verbs.md](tasks/verbs.md).

## Batch verdict aggregation - `verifyall-aggregate`

`spur task verifyall-aggregate` replaces agent-discretion rollup prose with deterministic code: it
reads a JSON array of per-task outcomes and emits a single batch verdict, excluding NOT-STARTED
tasks from the rollup.

```bash
spur task verifyall-aggregate --from-file .spur/run/verifyall-batch-input.json --json
```

- **`--from-file <path>`** points at a JSON array of `{ wbs, outcome, reason? }` rows (default
  `.spur/run/verifyall-batch-input.json`). `outcome` is one of
  `PASS · PARTIAL · FAIL · NOT-STARTED · UNKNOWN`.
- The aggregation rolls up every task **except** NOT-STARTED (those are reported separately in
  `notStarted[]`). The batch verdict is `FAIL` if any rolled-up task is FAIL; `PARTIAL` if any is
  PARTIAL; else `PASS`.
- **`--json`** emits `{ verdict, rolledUp[], notStarted[], summary }` where each entry is
  `{ wbs, outcome, verdict?, reason? }`.
- **Exit codes:** `0` on PASS/PARTIAL, `1` on FAIL (and on missing/invalid input), `2` invalid usage.

## Test scaffolding - `scaffold-tests`

`spur task scaffold-tests <wbs>` generates BDD test stubs from a task's `## Acceptance Criteria` -
one stub per scenario - so a spec'd task lands with a runnable test file from the start.

```bash
spur task scaffold-tests 0040 --json
spur task scaffold-tests 0040 --file tests/0040.test.ts
```

- **`--file <path>`** overrides the default target test file path.
- **`--json`** emits `{ wbs, targetFile, created, skipped, drifted, driftedScenarios[], warnings[] }`.
  `drifted`/`driftedScenarios[]` flag scenarios whose AC titles no longer match the existing test
  names; `warnings[]` carries non-fatal notices.
- **Exit codes:** `0` success, `1` error (e.g. task WBS not found), `2` invalid usage.

## The readiness matrix — `check --json`

`spur task check` is the **deterministic four-layer gate** over the corpus (design §3): L1
frontmatter, L2 section-matrix, L3 structure/format, L4 traceability. Run it bare for the whole
corpus, or with a WBS for one task:

```bash
spur task check --json              # whole corpus
spur task check 0040 --json         # one task; output is an array — read .[0].pass
spur task check --strict --json     # elevate ALL warnings to failures
spur task check 0040 --as done        # evaluate as the done row (lifecycle target, F92 R2)
spur task check 0040 --strict-core    # compatibility alias; not the done gate (use --as done)
```

**Folder resolution (task 0522):** a WBS-targeted check (`<wbs>` present, no `--folder`) resolves
the task across **all configured task folders** — the same resolution as `task show` / `task path` /
`task update` — so a task in an inactive configured folder is checked, not reported missing. An
explicit `--folder <path>` is normalized to an absolute path and restricts lookup to that single
directory (relative and absolute spellings are equivalent). Unscoped checks (no WBS) and
`task list` remain active-folder-only.

`--json` emits the structured matrix — per-task findings (missing sections, broken feature edges,
AC-coverage orphans via L4 traceability) keyed by WBS, plus a per-task `pass` verdict. **Query this,
do not re-derive it**: parse the JSON to answer "which tasks are ready?", "what's blocking 0040?",
or "are there orphaned scenarios?" rather than reading task files and re-implementing the checks.

The two flags are distinct gate profiles:

- **`--strict`** elevates *all* warnings to failures (the strictest reading).
- **`--as <status>`** evaluates the task as if it were already in `<status>` (F92 R2); the lifecycle
  guards pass the transition target. Validated against canonical task statuses; excluded with `--corpus`.
- **`--strict-core`** is a **compatibility alias** (F92 R2) kept so installed plugins/workflows that
  call it keep working. It runs the default severity computation against the task's *current* status
  and is no longer meaningful on its own. The lifecycle guards are `--as testing` (`wip→testing`) and
  `--as done` (`testing→done`); use `--as <status>` for gate checks.

See [tasks/verbs.md](tasks/verbs.md) for the JSON shape per finding.

## Corpus scan — `refresh` (kanban.md retired)

```bash
spur task refresh
```

Re-scans the task corpus and reports counts (`Corpus scanned — N tasks across M folder(s)`). With
`--json`, emits `{ folders, tasks }`. **`kanban.md` generation is retired** (A17 cutover) — the web
Task Kanban board is the daily driver. `refresh` does not write task files.

## Path resolution — `resolve` / `path`

```bash
spur task resolve docs/tasks/0040_add-email-validation.md
spur task resolve src/lib/validation.ts --json
spur task path 0040 --json
```

- `resolve <file-path>` maps a file path to its **owning task** (returns WBS + file). Strategies, in
  order: direct task-file match, filename WBS parse, then walk-up the tree (A10). `--strict` disables
  basename-WBS fallback. Exit `1` when no task owns the path.
- `path <wbs>` is the inverse — absolute task file path for a WBS.

## Lifecycle playbook

| Stage | How | Gate / evidence |
| --- | --- | --- |
| **Create** | `spur task create <title> --feature <id>` ([Creating tasks](#creating-tasks)), then fill sections ([tasks/section-editing.md](tasks/section-editing.md)) | `spur task check <wbs> --json` exits 0 |
| **Evaluate** | Readiness matrix ([check --json](#the-readiness-matrix--check---json)); `--precheck` before a pipeline run | `sp:spur-doctor` report cites the check rows |
| **Triage** | Structural finding → `check --fix`; L3 refusal → [tasks/l3-guard-cheatsheet.md](tasks/l3-guard-cheatsheet.md); batch admission → `spur task preflight <wbs> --json` | Re-run `check` until clean |
| **Enhance** | Replace one section from a temp file; batch refinement through `/sp:dev-refine --all --feature <id> --auto` | Same `check` passes; AC still traces to the feature |

- One deliverable per task; split rather than stack ACs from two features.
- Every AC is observable and verifiable by a named command or file, never by self-report.
- Status moves only through `update`/`record`; never hand-edit frontmatter.

## What this skill is NOT

- **Not the pipeline.** Driving a task through `task-pipeline.yaml`, HITL surfacing, and
  `workflow continue` is `sp:spur-dev`'s execution half — not here (R3).
- **Not validation logic.** This skill tells you *to run* `check`; the rules it enforces live in
  the CLI (`task check` / `feature check`), never restated as prose checks here.
- **Not features.** Feature authoring, hierarchical IDs, and AC conventions live in the companion
  **`spur feature` (see [features.md](features.md))**.

## References

| Reference | Covers |
| --------- | ------ |
| [tasks/verbs.md](tasks/verbs.md) | Per-verb flag detail, template variants, verdict + check JSON shapes, exit codes |
| [tasks/section-editing.md](tasks/section-editing.md) | The temp-file → `--section`/`--from-file` recipe; which sections to fill when; `record` vs. hand-editing |

## See also

- **`sp:spur-dev`** — the umbrella skill that orchestrates these verbs into the planning +
  execution loop. Use it to *drive* work; use this skill to *look up a verb*.
- **`spur feature` (see [features.md](features.md))** — the companion for `spur feature` (hierarchical IDs, AC conventions,
  traceability).

> **Shared option declarations (0618):** options shared across command modules resolve from
> `apps/cli/src/commands/shared-options.ts` (`SHARED_OPTIONS`). Never re-declare a shared flag
> inline in a command module — see SKILL.md "Shared option registry" and
> `docs/04_DESIGN.md` §1.0.1.
