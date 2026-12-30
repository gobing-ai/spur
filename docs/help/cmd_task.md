# spur task

> Manage tasks. WBS-numbered, markdown-backed work items linked to features. The task CLI
> owns status transitions, scalar frontmatter fields, and section edits; it never mutates
> `docs/tasks/<wbs>_*.md` directly. Backed by `PlanningWriteService` over the section-status
> matrix and the lifecycle FSM.

## Subcommands

| Subcommand | Description |
|---|---|
| `status` | Read-only noun readiness report |
| `create <title>` | Create a new task with race-safe WBS allocation |
| `show <wbs>` | Show a task by WBS (frontmatter at top level under `--json`) |
| `update <wbs> [status]` | Lifecycle transition, or `--section`/`--feature`/`--priority` mutation |
| `deps <wbs> <op> [values...]` | Mutate `dependencies[]` frontmatter (`set` \| `add` \| `remove` \| `clear`) |
| `sections <wbs> <op> [name]` | Initialize, add, or list canonical task sections (`init` \| `add` \| `list`) |
| `list` | List tasks with optional filtering (status / parent / feature) |
| `refresh` | Re-scan the task corpus and report counts (`kanban.md` retired — A17 cutover) |
| `refresh-roster <wbs>` | Regenerate a parent's sub-task roster block inside its `## Plan` |
| `batch-create` | Create many tasks from validated JSON (all-or-nothing) |
| `batch-plan <mode>` | Project a task batch: visible plan waves or dependency order |
| `batch-plan-children` | Project one task row's phase digits from the visible batch plan |
| `preflight [wbs]` | Batch preflight for one task: TABLE A STOP check, quick readiness, recovery hint |
| `wrapup <op>` | Run one deterministic wrapup-pipeline step (resolve, metrics, doc-sync guards, drift probe) |
| `record <wbs>` | Write Testing/Review from verify verdict; optional Solution backfill + status move |
| `verdict <wbs>` | Derive PASS/PARTIAL/FAIL/UNKNOWN gate verdict from a verify answer file |
| `review-evidence <wbs>` | Capture the attempt-bound review evidence manifest |
| `planning-digest <wbs>` | Print the task planning digest that binds design approval |
| `verifyall-aggregate` | Aggregate per-task verify outcomes into a deterministic batch verdict |
| `check [wbs]` | Validate a task file (or all tasks) through the four-layer check |
| `resolve <file-path>` | Map a file path to its owning task WBS |
| `path <wbs>` | Resolve a WBS to its absolute task file path |
| `run-link <wbs>` | Record a pipeline provenance link (for `--next` chains / testing→done guard) |
| `scaffold-tests <wbs>` | Generate BDD test stubs from task Acceptance Criteria |
| `migrate` | Run the A17 task corpus normalization report/apply pass |
| `gate <wbs> <mode>` | Run the task-pipeline quality gate (`run` \| `recheck` \| `light` \| `deferred` \| `status`) |
| `diffstat <wbs>` | Write the triage diffstat `.spur/run/<wbs>-diffstat.json` against the run base |

## spur task create

```
spur task create [options] <title>
```

| Argument | Description |
|---|---|
| `title` | Task title |

| Flag | Description |
|---|---|
| `--feature <id>` | Feature ID for traceability and Goal→Background derivation; a `done`/`cancelled` parent is rejected with up to three `active` sibling ids, a `verifying` parent is reopened to `active` (`featureReopened` in `--json`) |
| `--no-reopen` | Do not reopen a `verifying` parent feature to `active` — keeps the pre-1132 accept-as-is behavior; never bypasses the `done`/`cancelled` rejection |
| `--parent <wbs>` | Parent WBS for sub-task grouping |
| `--template <variant>` | Template variant: `standard · feature-impl · issue · review · meta · brainstorm` (default: `feature-impl` when `--feature` is given, else `standard`; unknown variant → exit 2) |
| `--requirements <text>` | Pre-filled Requirements body (normalized like batch items; makes the write-time size advisory reachable on single create) |
| `--plan <text>` | Pre-filled Plan body (ordered checklist) |
| `--folder <path>` | Custom tasks folder |
| `--dedupe-within <seconds>` | Override the default dedup window (seconds); guard is on (300s) by default when `--feature` is set |
| `--allow-duplicate-name` | Disable the dedup guard entirely (creates anyway) |
| `--skip-ready` | Skip ready preparation (backlog capture only, no model dispatch) |
| `--agent <selector>` | Agent used for ready preparation (defaults to the configured agent) |
| `--json` | Output machine-readable JSON |

### Example

```bash
spur task create "Implement OAuth callback handler" --feature F71
spur task create "Add unit tests" --parent 0089
spur task create "Brainstorm feature X" --template brainstorm
```

## spur task show

```
spur task show [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--section <name>` | Show only this section, byte-exact (repeatable) |
| `--sections <csv>` | Comma-separated section names to show (e.g. `Background,Plan`); combined with `--section` |
| `--summary` | Print frontmatter metadata plus a section index (name, heading, byte count) and total file size — no section bodies |
| `--json` | Output machine-readable JSON (frontmatter is a top-level field) |

### JSON shape

```json
{
  "wbs": "0088",
  "name": "customize new workflows...",
  "status": "done",
  "filePath": "...",
  "frontmatter": { ... }
}
```

## spur task update

Three mutation modes, composable in one invocation (applied in order: section → scalar fields → status), plus standalone assignment (`--assignee`, exclusive with `--section`):

### Mode (a): Lifecycle transition

```
spur task update [options] <wbs> <status>
```

### Mode (b): Section replace (body-only)

```
spur task update [options] <wbs> --section <name> --from-file <path>
```

### Mode (c): Scalar frontmatter field (allow-listed)

```
spur task update [options] <wbs> --feature <id>
spur task update [options] <wbs> --priority <P0..P3>
```

### Mode (d): Assignee (0848)

```
spur task update [options] <wbs> --assignee <spec-id>
```

Sets the `assignee` frontmatter field to an agent spec id via
`AgentCoordinationService.assignTask` (emits `task.assigned`). The id must match the agent-id format and
resolve to a spec under `.spur/agents/` — otherwise exit `2` naming the unknown id.

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |
| `status` | New status (for lifecycle transition) |

| Flag | Description |
|---|---|
| `--section <name>` | Section name to write (requires `--from-file`; body-only format) |
| `--from-file <path>` | File to read section body from (requires `--section`) |
| `--append` | With `--section`: append the new body after the existing section content (existing content + one blank line + new body; surrounding whitespace trimmed) instead of replacing it wholesale (task 1057). An empty/missing section is created. Requires `--section`; section names are case-sensitive |
| `--feature <id>` | Set the `feature_id` frontmatter field (allow-listed post-create path); same parent-status guard as `create`: `done`/`cancelled` rejected, `verifying` reopened to `active` (`featureReopened` in `--json`) |
| `--no-reopen` | Do not reopen a `verifying` parent feature to `active` on this link |
| `--priority <p>` | Set the `priority` frontmatter field (`P0`–`P3`) |
| `--ac-numbering <mode>` | Set the `ac_numbering` frontmatter field (task-local) — opts the task into the Requirements↔AC coverage check |
| `--ac-altitude <mode>` | Set the `ac_altitude` frontmatter field: `graduating` (default; DD-09 feature-AC subset rule enforced) or `task-local` (skip it — task scenarios are intentionally not feature ship criteria) |
| `--estimate-hours <n>` | Set the `estimate_hours` frontmatter field (positive number) — decomposition size estimate; the inline pipeline driver dispatches no subagent at/below its 1-hour floor |
| `--complexity <value>` | Set the `complexity` frontmatter field — task difficulty for stage routing. Accepted: `simple` \| `normal` \| `complex`; absent reads as `normal`, reported as defaulted |
| `--no-lifecycle` | Suppress lifecycle workflow run creation (used by `task-pipeline.yaml` to avoid orphaned lifecycle runs) |
| `--assignee <spec-id>` | Set the `assignee` frontmatter field to an agent spec id (validated against the id format and `.spur/agents/`) |
| `--add-tag <tag>` | Add a tag to the `tags` list (repeatable; idempotent). `fleet:auto` authorizes GTD fleet dispatch |
| `--remove-tag <tag>` | Remove a tag from the `tags` list (repeatable; absent tags are a no-op) |
| `--force-done` | Allow transitioning to `done` even when the verify verdict is not PASS, or when the artifact carries no usable `confidence` level (`HIGH`/`MEDIUM`/`LOW`, task 1068 R3); records an override (task 0292) |
| `--provenance-bypass` | Record an audited provenance-bypass link when no pipeline run exists (replaces the `SPUR_PROVENANCE_OVERRIDE` env var; pair with `--force-done`) |
| `--reason <text>` | Rationale for a forced-done override (paired with `--force-done`; persisted as `done_reason`) |
| `--verdict-dir <path>` | Directory holding `<wbs>-verdict.json` artifacts |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |
| `--attempt-token <token>` | Attempt token of a live task claim (required while another claim blocks the write; 1656 R4) |

Sections replace, with one exception: `--section "Q&A"` **appends** a timestamped
`#### Q&A entry — <ISO>` block instead of overwriting prior entries. Start the body with
`<!-- qa:replace -->` to replace the section wholesale.

`--append` generalizes extending a populated section without destroying it (task 1057): the
new body is written after the existing content separated by one blank line — no timestamp
wrapper. On `Q&A`, explicit `--append` writes the body generically (skipping the timestamped
entry wrapper); the `<!-- qa:replace -->` marker still forces wholesale replace.

### Examples

```bash
spur task update 0089 wip                                    # lifecycle transition
spur task update 0089 done                                   # guarded — requires non-empty Plan
spur task update 0089 --section Plan --from-file ./plan.md   # section replace
spur task update 0089 --section Solution --from-file ./solution.md
spur task update 0089 --feature F71                          # set feature_id edge
spur task update 0089 --priority P0                          # set priority
spur task update 0089 wip --no-lifecycle                     # pipeline-only flag
spur task update 0089 --section Review --from-file ./addendum.md --append   # extend, don't replace
```

> **`done` is guarded:** `task update <wbs> done` refuses if the `### Plan` section is empty
> or placeholder-only. Fill the Plan section first, then transition.

### Task statuses

```
backlog → todo → wip → testing → blocked → done  (also: cancelled)
```

`done` is re-enterable (reopen with warning + mandatory History entry).

## spur task list

```
spur task list [options]
```

| Flag | Description |
|---|---|
| `--status <s>` | Filter by status |
| `--phase <p>` | Filter by phase (legacy alias for `--status`) |
| `--parent <wbs>` | Filter by parent WBS |
| `--feature <id>` | Filter by linked feature ID (`feature_id` edge — exact match) |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Filters combine with AND. The `--feature` filter is the enumeration primitive for
feature-level execution loops (e.g. `feature-dev.yaml`'s `execute-tasks` state).

### JSON shape

Array of task objects: `[{ wbs, name, status, filePath, frontmatter }, ...]`

## spur task refresh

```
spur task refresh [options]
```

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON (emits `{folders, tasks}`) |

Re-scans the task corpus and reports folder/task counts. The generated `kanban.md` artifact
was retired in the A17 cutover (task 0192) once the web Task Kanban board became the daily
driver — this verb no longer writes any file.

## spur task refresh-roster

```
spur task refresh-roster [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Parent task WBS number |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON: `{wbs, childCount, written}` |

Regenerate a parent's sub-task roster block inside its `## Plan` (the generator half of the
0121 roll-up gate, task 0123). Scans `parent_wbs` children, renders a WBS·title·status
table between `refresh-roster` auto-gen markers, and writes idempotently — inserting the
block (preserving hand-written Plan content) when absent, rewriting in place when present.
Zero children → clean no-op (`written:false`); no `## Plan` → error.

## spur task batch-create

```
spur task batch-create [options] --file <path>
```

| Flag | Description |
|---|---|
| `--file <path>` | Path to the batch JSON file (validated against `task-batch.schema.json`) — required |
| `--folder <path>` | Custom tasks folder |
| `--skip-ready` | Skip ready preparation (write supplied content as-is, no model dispatch) |
| `--agent <selector>` | Agent used for ready preparation (defaults to the configured agent) |
| `--json` | Output machine-readable JSON |

All-or-nothing: if any task in the batch fails validation, none are created. This is the
**LLM→CLI gate** for bulk task creation.

## spur task batch-plan

```
spur task batch-plan [options] <mode>
```

| Argument | Description |
|---|---|
| `mode` | `waves` \| `order` |

| Flag | Description |
|---|---|
| `--tasks <file>` | Tasks JSON file: `{wbs, name}[]` for `waves`, `{wbs, dependencies?, files?, estimateHours?, priority?}[]` for `order` |
| `--concurrency <n>` | Parallel slots for `order` (positive integer, default 2) |

The batch driver's letters-first visible plan (script-absorption PR-5; replaces the plugin script
`batch-plan`). JSON on stdout: `waves` → `{ waves }` (A Prepare batch, B…Y one row per task, Z Batch
report), `order` → `{ order, waves, cycle, overlaps, mode, reason, hours }` (a cycle is data, not an error).
Ties break by longest estimated remaining chain, then priority, then WBS. `hours` is
`{ sequential, parallel }`, or `null` on a cycle or when any task lacks `estimateHours`.
Files resolve against the project directory. Exit `0` success, `1` unreadable/invalid input, `2`
usage error. The former `task-children` mode was removed in task 1290 (any mode other than `waves` or
`order` is a usage error); use `spur task batch-plan-children`.

## spur task batch-plan-children

```
spur task batch-plan-children --letter <A-Z> --plan <file>
```

| Flag | Description |
|---|---|
| `--letter <letter>` | Task row letter `A`–`Z` |
| `--plan <file>` | `spur workflow show --format todo --json` payload or a bare plan array |

One task row's phase digits from the batch driver's visible plan, as JSON on stdout. Exit `0`
success, `1` unreadable/invalid input, `2` usage error.

## spur task preflight

```
spur task preflight [options] [wbs]
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number (or feature ID with `--next`) |

| Flag | Description |
|---|---|
| `--status <status>` | Task status (default: read from the task file) |
| `--deps <list>` | Comma-separated dependency WBS list (default: the task frontmatter) |
| `--dep-status <map>` | Dependency statuses, e.g. `0275:done,0276:todo` (default: read per dependency) |
| `--operation <op>` | Quick command-aware readiness for `run` \| `refine` \| `verify` |
| `--filtered-count <n>` | Status-filtered candidate set size (`0` = empty set) |
| `--required-sections <list>` | Required planning sections (comma-separated) |
| `--present-sections <list>` | Planning sections present in the task (comma-separated) |
| `--force` | Verify-only: re-verify an already-done/cancelled task instead of skipping |
| `--recovery` | Print the one-shot `/sp:dev-*` recovery hop for the status instead of a decision |
| `--next` | Resolve the read-only primary route and frozen feature frontier with a selection digest |
| `--classify-feature <json>` | Classify feature findings into aborting / non-aborting (1132 R4) and exit |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Read-only admission decision the batch driver runs before each launch (script-absorption PR-5;
replaces the plugin script `batch-preflight`). Without `--status`, status, dependencies and their
statuses come from the task corpus. Exit `0` run (or recovery hint printed / non-aborting
classification), `2` skip, `1` usage error, unreadable task or aborting classification.

## spur task wrapup

```
spur task wrapup [options] <op>
```

| Argument | Description |
|---|---|
| `op` | `resolve` \| `route-reason` \| `metrics` \| `doc-sync-snapshot` \| `doc-sync-scope` \| `doc-supersession` \| `drift-probe` |

| Flag | Description |
|---|---|
| `--run-id <id>` | Workflow run id (env: `__runId`) |
| `--tasks <json>` | JSON array of four-digit WBS strings (env: `tasks`) |
| `--mode <mode>` | Projected wrapup mode for `route-reason` (env: `mode`) |
| `--spur-bin <cmd>` | Spur invocation for nested lookups (env: `spurBin`; default: this spur) |

The `wrapup-pipeline.yaml` deterministic steps (script-absorption PR-5; replaces the plugin scripts
`wrapup-steps` and `wrapup-drift-probe`). Each step writes its `.spur/run/<runId>-*` artifact and
exits `0` once it ran — the verdict lives in the status file; `1` = a validation failure or a
mis-invocation (empty run id), `2` = unknown op.

## spur task record

```
spur task record [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--verdict-file <path>` | Path to verdict JSON (default: `.spur/run/<wbs>-verdict.json`) |
| `--solution-from-diff` | Backfill `## Solution` from `git diff` when bare |
| `--no-lifecycle` | Suppress lifecycle workflow run creation (used by `task-pipeline.yaml` to avoid orphaned lifecycle runs) |
| `--transition <status>` | Optional lifecycle transition (e.g. `testing`) |
| `--attempt-token <token>` | Attempt token of a live task claim (required while another claim blocks the write; 1656 R4) |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Write Testing/Review from the verify verdict; optional Solution backfill from `git diff` and
status transition. **Never transitions to `done`** — the gate stays in the workflow.

## spur task verdict

```
spur task verdict [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--from-answer <path>` | Path to the verify answer text file (default: `.spur/run/<wbs>-verify-answer.txt`) |
| `--fallback-answer <path>` | Markdown cert used only when `--from-answer` is absent; never a rescue for a rejected typed answer |
| `--standalone [runId]` | Internal verification-workflow input; require a current full-tier receipt, task check, exact criterion coverage and (when supplied) the workflow's passing gate observation |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Derive the **PASS/PARTIAL/FAIL** gate verdict from the verify-step answer file and write
`.spur/run/<wbs>-verdict.json`. PASS only if the agent reported PASS **and** `spur task check`
passes; otherwise FAIL. The deterministic replacement for grep-over-prose in the pipeline
verify step (task 0109). Consumed by the completion gate and by `spur task record`.

A JSON answer (`.spur/run/<runId>-review-cert.json`) takes the typed path instead: every MET row
must cite `evidenceRefs` resolving to entries in that attempt's
`.spur/run/<runId>-review-evidence.json`, so a claim without captured proof records a non-PASS
review attempt.

## spur task planning-digest

```
spur task planning-digest [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Print the task's planning digest (`computePlanningDigest` over the task file): the identity an
approved design record (`.spur/run/<wbs>-design-approval.json`) is bound to, so a changed design
asks for approval again. Internal plumbing for the task pipeline's design-approval gate.

## spur task review-evidence

```
spur task review-evidence [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--run <runId>` | Workflow run id; names the manifest `.spur/run/<runId>-review-evidence.json` |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Capture the attempt-bound review evidence plane before reviewer dispatch: the gate's tree digest,
the check-receipt rows (with a reused receipt's origin run), and every named `(pass)`/`(fail)`
result in the captured gate log. Also clears the previous attempt's reviewer outputs, so a later
review cannot be certified by an earlier attempt's artifacts.

## spur task check

```
spur task check [options] [wbs]
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number (validates all tasks when omitted) |

| Flag | Description |
|---|---|
| `--strict` | Elevate ALL warnings to failures |
| `--strict-core` | Compatibility alias kept for installed plugins/workflows; no longer meaningful on its own — the lifecycle guards use `--as testing` / `--as done` |
| `--fix` | Repair structural findings in place (heading presence/level, section order, R-item checkboxes) — never authors content, never removes off-variant sections (task 0619) |
| `--as <status>` | Evaluate the task AS if it were in `<status>` — the lifecycle guards pass the transition target so `testing → done` checks the done row. Omitted → current-status diagnostics |
| `--precheck` | Also run the implement-readiness prechecks (size, evidence channel); failures are errors. Requires `wbs`; incompatible with `--corpus` |
| `--corpus` | Explicit unsuppressed audit of active tasks and features; warnings are advisory |
| `--since <ref>` | Scope the corpus fog comparison to changes since a git ref (requires `--corpus`) |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

**Four-layer check:** L1 Zod frontmatter (hard) · L2 section presence (status matrix) · L3
format · L4 traceability. The L4 layer covers:

- **Edge resolution:** `feature_id` / `parent_wbs` / `dependencies` resolve to real tasks.
- **AC coverage (DD-09):** task scenarios must be a subset of the linked feature's AC by
  normalized title (warnings by default; `--strict` elevates).
- **Parent↔child roll-up (ADR-020 amendment 2026-06-25, task 0121):** for a decomposition
  parent, warn when the parent is `done` with an open child, when all children are closed
  but the parent is still open, or when the parent `## Plan` lacks a sub-task roster
  table — all warnings, `--strict` elevates; inert for tasks with no children.

## spur task resolve

```
spur task resolve [options] <file-path>
```

| Argument | Description |
|---|---|
| `file-path` | File path to resolve |

| Flag | Description |
|---|---|
| `--strict` | Match only the exact corpus path (no basename-WBS fallback) |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Resolves a file path to its owning task WBS. Exit 0 + JSON `{wbs, filePath}` if the path is a
task file; exit 1 "No owning task found" otherwise. Strategies: direct match, filename WBS
parse, walk-up (A10).

## spur task path

```
spur task path [options] <wbs>
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Resolve a WBS to its absolute task file path. The inverse of `spur task resolve`.

## spur task deps

```
spur task deps [options] <wbs> <op> [values...]
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |
| `op` | `set` \| `add` \| `remove` \| `clear` |
| `values...` | Dependency WBS values (`set`/`add`/`remove` only) |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Mutate the `dependencies[]` frontmatter array. CLI-gated — never hand-edit the task file.

```bash
spur task deps 0042 set 0040 0041
spur task deps 0042 add 0043
spur task deps 0042 remove 0040
spur task deps 0042 clear
```

## spur task sections

```
spur task sections [options] <wbs> <op> [name]
```

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |
| `op` | `init` \| `add` \| `list` |
| `name` | Canonical section name (required for `add`) |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Matrix-enforced section mutation. Prefer `update --section --from-file` for body content.

## spur task verifyall-aggregate

```
spur task verifyall-aggregate [options]
```

| Flag | Description |
|---|---|
| `--from-file <path>` | JSON array of `{wbs,outcome[,reason]}` rows |
| `--json` | Output machine-readable JSON |

Deterministic batch rollup for `/sp:dev-verify --all` (replaces agent-discretion prose). Outcomes:
`PASS` / `PARTIAL` / `FAIL` / `NOT-STARTED` / `UNKNOWN`.

## spur task run-link

```
spur task run-link [options] <wbs>
```

| Flag | Description |
|---|---|
| `--source <source>` | Link source identifier (e.g. `next-auto`) (default `chain`) |
| `--run-id <id>` | Explicit `run_id` (auto-generated when omitted) |
| `--json` | Output machine-readable JSON |

Record a pipeline provenance link used by `--next` auto chains so the testing→done guard can
prove a real verify/record path ran.

## spur task scaffold-tests

```
spur task scaffold-tests [options] <wbs>
```

| Flag | Description |
|---|---|
| `--file <path>` | Output path for generated stubs |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Generate BDD test stubs from the task's `## Acceptance Criteria` scenarios.

## spur task migrate

```
spur task migrate [options]
```

| Flag | Description |
|---|---|
| `--dry-run` | Produce the full report without writing files |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

Runs the A17 corpus normalization pass over the active task folder. Dry-run reports the same
per-file changes without writing; apply writes through the corpus migrator's atomic write path.
Idempotent: a second run over a migrated corpus is a no-op. The live `docs/tasks2/` corpus was
migrated 2026-07-04 (task 0192); subsequent runs are no-ops.

## spur task gate

```
spur task gate [options] <wbs> <mode>
```

| Flag | Description |
|---|---|
| `--cmd <command>` | Full-tier gate command (overrides env `qualityGateCmd`) |
| `--probe-cmd <command>` | Gate probe command (overrides env `gateProbeCmd`) |
| `--run-id <id>` | Receipt run identity (overrides env `runId`; default `pipeline-<wbs>`) |

The task-pipeline quality gate (the `test` / `test-recheck` states). Writes
`.spur/run/<wbs>-test-gate.{log,findings,status,attempt}`; `run` with a proof digest also writes the
`check-receipt/v1` receipt. `status` prints the `{reuse, reason}` receipt verdict as the last stdout
line without running anything. Exit `0` PASS / DEFERRED / status, `1` FAIL, `2` usage error.

## spur task diffstat

```
spur task diffstat <wbs>
```

Diff the working tree against `.spur/run/<wbs>-base.sha` and write
`.spur/run/<wbs>-diffstat.json` `{files, insertions, deletions, paths, sensitive}` for the triage
lane. Fail safe: a missing or malformed base or a failing git call writes `sensitive: true` and
exits `0`. Exit `1` only when stdout is redirected onto the artifact itself.

## spur task status

```
spur task status [--json] [--json-envelope]
```

Report task totals, lifecycle counts and readiness across configured task folders.
The default operation is read-only. Unavailable evidence is reported explicitly.

| Flag | Description |
|---|---|
| `--json` | Emit the structured `nounStatus` report as JSON |
| `--json-envelope` | Wrap JSON in the standard output envelope |

## spur task claim

```
spur task claim [options] <wbs>
```

Owner-bound corpus claim (1656 R4): claims a `todo` task (or an expired/released managed `wip`
task) and transitions a fresh claim to `wip` through the guarded gate. Exactly one concurrent
claim wins; the others receive the typed `already-claimed` refusal. The lease carries an opaque
`attemptToken` that claimed mutations (`task update --attempt-token`, `task record --attempt-token`,
`task heartbeat`, `task release`) must present.

| Argument | Description |
|---|---|
| `wbs` | Task WBS number |

| Flag | Description |
|---|---|
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

## spur task heartbeat

```
spur task heartbeat [options] <wbs> --attempt-token <token>
```

Renew the exact current owner+attempt of a claim while unexpired; a stale or foreign token is
refused with `stale-claim`.

| Flag | Description |
|---|---|
| `--attempt-token <token>` | Attempt token issued by `task claim` |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

## spur task release

```
spur task release [options] <wbs> --attempt-token <token>
```

Release a claim without demoting the task: a released `wip` task is claimable again with a new
fence and its evidence intact.

| Flag | Description |
|---|---|
| `--attempt-token <token>` | Attempt token issued by `task claim` |
| `--folder <path>` | Custom tasks folder |
| `--json` | Output machine-readable JSON |

## See Also

- [Daily Development Guide](./how_to_use_spur_for_daily_software_development.md) — §5.1 Planning
- [spur feature](./cmd_feature.md) — hierarchical features that tasks link to
- `docs/04_DESIGN.md` — §7.1 `spur task` commands (canonical surface)
