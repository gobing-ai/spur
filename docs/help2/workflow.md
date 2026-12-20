# spur workflow

Validate and execute workflow YAML files: multi-step pipelines declared as state machines —
implement/check/fix loops, the single-task pipeline, feature umbrellas, ideation and wrap-up
phases.

## Subcommands

| Subcommand | Description |
| --- | --- |
| `validate <file>` | Validate a workflow definition |
| `run <file>` | Execute a workflow definition |
| `show <file>` | Render a definition: mermaid diagram (default) or todo checklist |
| `continue [run-id]` | Resume a paused (HITL) workflow run |
| `cancel <run-id>` | Cancel a single non-terminal run by id |
| `list` | List available workflow YAML files |
| `trace [run-id]` | Show persisted workflow run history |
| `progress <run-id>` | Project a run's structured progress: current state, action attempts, next transitions |
| `summary` | Measured execution summary of runs, or a batch roll-up |
| `profile <workflow>` | Per-node step profile of the last N runs with cache-window flags |
| `cost` | Per-workflow wall-clock/cost from real runs; with `--budget`, the pipeline budget gate |
| `clean` | Housekeeping: finalize stale runs and reclaim retained logs |
| `persist-out` | Before worktree teardown: copy run rows, run records and cited/owned evidence into this tree |
| `persist-check` | Pre-removal assertion that a worktree owns no unpersisted durable evidence |
| `commit-guard-start` / `commit-guard-stage` / `commit-guard-check` | Stage only the paths this run wrote (the nested `commit-guard <op>` spelling was removed in 1290) |

## spur workflow validate

```bash
spur workflow validate <file> [--no-schema] [--json]
```

Schema plus semantic validation. Use it as the gate after editing any workflow YAML:

```bash
spur workflow validate .spur/workflows/basic.yaml --json
```

## spur workflow eval

```bash
spur workflow eval [pipelines...] [--fixture <name>] [--split <tuning|holdout|all>] [--runs <n>] [--label <name>] [--keep] [--dry-run] [--json]
spur workflow eval --improvement-request <path> [--json]
```

| Flag | Description |
| --- | --- |
| `--fixture <name>` | Fixture template to run (repeatable; overrides `--split`) |
| `--split <tuning\|holdout\|all>` | Manifest stratum to run (default: `all`) |
| `--runs <n>` | Runs per pipeline for variance (1-20, default 1) |
| `--label <name>` | Label recorded on the report (default: `run`) |
| `--keep` | Retain the run worktree and report its path |
| `--dry-run` | Print the resolved plan and create nothing |
| `--improvement-request <path>` | Service one sealed workflow-eval measurement request and publish its receipt; exclusive with every other operand |
| `--json` | Machine-readable report |

## spur workflow promote-check

```bash
spur workflow promote-check [--candidates <path>] [--workflows-dir <dir>] [--db <path>] [--now <iso>] [--json]
```

| Flag | Description |
| --- | --- |
| `--candidates <path>` | Candidate record (default: `config/workflow-candidates.json`) |
| `--workflows-dir <dir>` | Workflow definitions (default: `config/workflows`) |
| `--db <path>` | Project database (default: `.spur/spur.db`) |
| `--now <iso>` | Clock override for deadline evaluation |
| `--json` | Machine-readable report |

## spur workflow promote-evaluate

```bash
spur workflow promote-evaluate <id> [--candidates <path>] [--workflows-dir <dir>] [--db <path>] [--now <iso>] [--eval-report <path>] [--baseline-eval-report <path>] [--json]
```

| Flag | Description |
| --- | --- |
| `--candidates <path>` | Candidate record (default: `config/workflow-candidates.json`) |
| `--workflows-dir <dir>` | Workflow definitions (default: `config/workflows`) |
| `--db <path>` | Project database (default: `.spur/spur.db`) |
| `--now <iso>` | Clock override for the measurement window |
| `--eval-report <path>` | Candidate `spur workflow eval --json` report (supplies `holdoutPassRate`) |
| `--baseline-eval-report <path>` | Baseline `spur workflow eval --json` report |
| `--json` | Machine-readable report |

## spur workflow promote-resolve

```bash
spur workflow promote-resolve <id> --decision <promote|retire|hold> [--candidates <path>] [--json]
```

| Flag | Description |
| --- | --- |
| `--decision <decision>` | `promote`, `retire` or `hold` (required) |
| `--candidates <path>` | Candidate record (default: `config/workflow-candidates.json`) |
| `--workflows-dir <dir>` | Workflow definitions (default: `config/workflows`) |
| `--json` | Machine-readable report |

## spur workflow run

```bash
spur workflow run <file> [--run-id <id>] [--vars <json>] [--dry-run] [--async]
spur workflow run [--no-plan] [--quiet] [--silent] [--verbose] [--detail <level>]
spur workflow run [--trace-file] [--no-log] [--no-summary] [--steer] [--json]
```

| Flag | Description |
| --- | --- |
| `--run-id <id>` | Persisted run id for the workflow run |
| `--vars <json>` | Per-run variable overrides as a JSON object |
| `--from <state-id>` | Start a fresh run at this state/node (must be declared `startable: true`) instead of the entry point |
| `--from-run <run-id>` | With `--from`: inherit the source run's effective vars and record lineage |
| `--dry-run` | Validate and walk transitions without executing actions |
| `--async` | Start in a detached background process; monitor with `trace` |
| `--no-plan` | Suppress the run-start plan preview (synchronous runs only) |
| `--quiet` | Suppress plan and per-step progress; keep the final summary |
| `--silent` | Suppress all routine output; errors still set a non-zero exit |
| `--verbose` | Include transitions and correlation diagnostics |
| `--detail <level>` | Human detail: `minimal` \| `invocation` \| `full` |
| `--trace-file` | Append a redacted JSONL trace under `.spur/workflow/` |
| `--no-log` | Skip the consolidated `.spur/run/<RUNID>.log` |
| `--no-summary` | Skip the terminal execution summary `.spur/run/<RUNID>-summary.{md,json}` |
| `--steer` | Accept in-process steering commands on stdin at action boundaries |

```bash
spur workflow run .spur/workflows/task-pipeline.yaml --vars '{"wbs":"0010"}'
spur workflow run .spur/workflows/basic.yaml --dry-run --json
spur workflow run .spur/workflows/task-pipeline.yaml --vars '{"wbs":"0010"}' --async
```

> **Three gotchas, learned the hard way:**
>
> - `--vars` takes a **JSON object** — there is no `--var key=value` form.
> - `--vars` values must be **strings** — pass lists as JSON strings:
>   `--vars '{"tasks":"[\"0010\",\"0011\"]"}'`.
> - Output flags are exclusive: `--quiet` and `--verbose` cannot combine; `--silent` combines
>   with neither; `--steer` cannot combine with `--json` or `--async` (all exit `2`).

Synchronous human runs print a plan preview and live per-step progress (both suppressed under
`--json` and on `--async`). `status` in the result JSON is authoritative: `done` → exit 0, any
other terminal → non-zero.

## spur workflow show / list

```bash
spur workflow show <file> [--format <name>] [--json]
spur workflow list [--json]
```

`show` renders a definition read-only: a mermaid FSM diagram by default, or a declared-step
checklist with `--format todo`. `list` enumerates workflow YAML files from the configured
`workflows.paths` — shipped installs resolve the package's `bundled:workflows` layer, and the
unconfigured fallback is `.spur/workflows/`. A project YAML dropped into `.spur/workflows/` is
invisible to `list` until you add that path to config, though `workflow show <name>` still
finds it via its project-then-bundled name probe.

## spur workflow continue

```bash
spur workflow continue [run-id] [--yes] [--force] [--answer <yes|no|cancel>] [--answer-text <text>] [--wait] [--no-summary] [--json]
```

Resume a paused (HITL) run; omit the id to take the most recent paused run. The three flags do
different jobs: `--yes` skips only the CLI confirmation, `--answer` injects the HITL gate answer
before guards re-evaluate (it does **not** imply `--yes`; `--answer-text` answers a pending
input gate with free text), and `--force` proceeds despite
workflow-definition drift. `--no-summary` skips the terminal execution summary for the resumed run.
`--wait` polls a daemon-waited external job here until it settles, then resumes (D94); it
cannot be combined with `--async`.

```bash
spur workflow continue <run-id> --yes --answer yes
```

## spur workflow cancel / clean / trace

```bash
spur workflow cancel <run-id> [--json]
spur workflow clean [--older-than <minutes>] [--force] [--logs] [--dry-run] [--json]
spur workflow trace [run-id] [--view progress] [--workflow <name>] [--status <status>] [--since <iso-date>]
spur workflow trace [--last <n>] [--follow] [--poll <ms>] [--output] [--timeout <ms>] [--json]
```

| Flag | Description |
| --- | --- |
| `--view <name>` | Projection view for `<run-id>`: `progress` (requires a run id; not with `--follow`/`--output`) |

`cancel` stops one non-terminal run by id (a live async worker's process group is SIGTERMed).
`clean` is the bulk/stale variant: finalize runs stuck past `--older-than` minutes (default 30)
and reclaim retained logs (`--logs` scopes to logs only; `--force` takes everything non-terminal;
`--dry-run` lists without writing). `trace` is the observability verb — recent runs, one run's
timeline, or `--follow` polling a live run until terminal (`--output` streams the run log
instead; `--timeout` sets a caller deadline in milliseconds).

```bash
spur workflow trace <run-id> --follow
spur workflow clean --older-than 60 --dry-run
```

## spur workflow summary

```bash
spur workflow summary (--progress <[label=]file>... | --rollup <[label=]file>...) [--transcript <path>] [--since <iso>] [--markdown]
```

| Flag | Description |
| --- | --- |
| `--progress <[label=]file>` | Progress JSON of a run (repeatable) |
| `--rollup <[label=]file>` | Close-written `<run>-summary.json` (repeatable; excludes `--progress`) |
| `--transcript <path>` | Transcript JSONL path (default: the active host session) |
| `--since <iso>` | Measure from this instant |
| `--markdown` | Render the Markdown table instead of JSON |

## spur workflow profile

```bash
spur workflow profile <workflow> [--last <n>] [--window <sec>] [--spur-bin <cmd>] [--json]
```

| Flag | Description |
| --- | --- |
| `--last <n>` | Recent done runs to sample (default 20) |
| `--window <sec>` | Cache window in seconds (default 300) |
| `--spur-bin <cmd>` | spur invocation for the trace reads |
| `--json` | Output machine-readable JSON |

## spur workflow cost

```bash
spur workflow cost [--workflow <name>]... [--by-state] [--include-bookkeeping] [--since <YYYY-MM-DD>] [--budget <file>] [--measured-file <json>] [--json]
```

| Flag | Description |
| --- | --- |
| `--workflow <name>` | Restrict to a workflow (repeatable) |
| `--by-state` | Report per-state rows instead of per-workflow rows |
| `--include-bookkeeping` | Keep bookkeeping workflows in the default cohort |
| `--since <YYYY-MM-DD>` | Only runs created on/after this UTC date |
| `--budget <file>` | Run the pipeline budget gate against this budget file |
| `--measured-file <json>` | With `--budget`: read measured values from this file instead of the DB |
| `--json` | Output machine-readable JSON |

Per-workflow wall-clock and cost from REAL (terminal, non-dry) runs in `.spur/spur.db` (default
cohort: every definition in `.spur/workflows/` minus bookkeeping workflows). With `--budget`,
runs the per-pipeline budget gate instead: exit `1` on over-budget, missing-budget, or
silent-raise failure. `--json` emits the byte-stable baseline payload (workflow + state rows,
key-sorted). Absorbed from the retired `real-run-cost` / `pipeline-budgets` scripts (PR-9).

## Progress view

```bash
spur workflow trace <run-id> --view progress [--json]
```

Read-only projection of one run: the current state, every declared action with its recorded
attempts, and the candidate next transitions. The projection is computed in `packages/app`
(`projectWorkflowProgress`) and the verb only renders it, so `--json` is the projection itself.
A running or incomplete run exits `0` and prints unanswered values as `unknown`; an unknown
run id exits `1` with `Run <run-id> not found.`

```bash
spur workflow trace <run-id> --view progress --json
```

## spur workflow proposals

```bash
spur workflow proposals [--status <status>]... [--target <path>] [--limit <n>] [--json]
```

| Flag | Description |
| --- | --- |
| `--status <status>` | Filter by status (repeatable) |
| `--target <path>` | Filter by `target_path` |
| `--limit <n>` | Max rows (default 100) |
| `--json` | Output machine-readable JSON |

The typed RSI proposal queue in `.spur/spur.db`, newest `updated_at` first. Rows are written by
`proposal-ingest`, never by hand.

## spur workflow proposal-ingest

```bash
spur workflow proposal-ingest --file <json> [--json]
```

| Flag | Description |
| --- | --- |
| `--file <json>` | Proposal payload: an array or `{"proposals": [...]}` |
| `--json` | Output machine-readable JSON |

Ingests the JSON proposals `history-anatomy` and `sp:spur-doctor` emit beside their Markdown
reports. Every item is validated before any write, so one invalid item exits `1` with zero rows.
Active duplicates update in place; SIM suppression refuses a cooling-down target or a hypothesis
that already failed. Missing `--file` exits `2`.

## spur workflow memory

```bash
spur workflow memory [--finding-key <key>] [--target <path>] [--limit <n>] [--json]
```

| Flag | Description |
| --- | --- |
| `--finding-key <key>` | Dedupe key to look up |
| `--target <path>` | `target_path` to look up |
| `--limit <n>` | Max rows per list (default 200) |
| `--json` | Output machine-readable JSON |

Self-Improvement Memory: prior `promoted` / `pr-opened` trials with their hypothesis and measured
delta as prior-success guidance, prior `rejected` / `reverted` / `error` trials with their root
causes, plus every active cooldown. Only the negative trials and cooldowns suppress; a promoted
hypothesis never blocks a follow-up proposal. `cooldownActive` is meaningful only when both keys
are given.

## spur workflow trial-record

```bash
spur workflow trial-record --proposal <id> --outcome <outcome> --delta-file <json> [--root-cause <text>] [--cooldown-hours <n>] [--run-id <id>] [--json]
```

| Flag | Description |
| --- | --- |
| `--proposal <id>` | Proposal the trial belongs to |
| `--outcome <outcome>` | `promoted`, `pr-opened`, `rejected`, `reverted`, `error` |
| `--delta-file <json>` | Measured-delta JSON object |
| `--root-cause <text>` | Required for `rejected` / `reverted` / `error` |
| `--cooldown-hours <n>` | Arm a cooldown of `n` hours |
| `--run-id <id>` | Evaluation or canary run id |
| `--json` | Output machine-readable JSON |

The trial insert and the proposal's status/cooldown move are one atomic write. `error` returns the
proposal to `queued`. Unknown `--proposal` exits `1` with `NOT_FOUND`; a negative outcome without
`--root-cause` exits `1` with `VALIDATION_FAILED`.

## spur workflow persist-out

Flat since task 1242, which retired the inline driver and its `spur workflow inline *` transport
(interactive runs now use `spur workflow run … --vars '{"executor":"host"}'` plus
`spur workflow continue`).

| Flag | Description |
|---|---|
| `--from <worktree>` | Source worktree |
| `--task-file <path>` | Merged task file whose cited/owned evidence rides along (repeatable) |

Copy a worktree's run provenance and owned evidence into this tree (fail closed).

## spur workflow persist-check

| Flag | Description |
|---|---|
| `--from <worktree>` | Worktree about to be removed |
| `--task-file <path>` | Task file whose `<wbs>-` evidence the worktree owns (repeatable) |
| `--run-id <id>` | Run id whose `<run-id>-` evidence the worktree owns (repeatable) |
| `--root <invoke-tree>` | Invoking (main) tree (default: the git common dir's parent) |
| `--success-json <path>` | `persist-out` result to read skips from |

WT-4 pre-removal assertion: exit `1` when owned evidence is missing, divergent or unforwarded.

## Commit guard verbs

```
spur workflow commit-guard-<start|stage|check> [options] [-- <paths…>]
```

Run-scoped staging guard for driver commit steps (replaced the plugin script `commit-guard`,
script-absorption PR-4; flattened from `commit-guard <op>` in task 1290, which removed the
nested spelling). `commit-guard-start` fingerprints HEAD and the dirty files into
`.spur/run/<run>-tree-start.json`; `commit-guard-stage` stages only listed paths the run wrote and prints
`{staged, foreign}`; `commit-guard-check` prints `{foreign}` and stages nothing. Exit codes: `0` ok, `1` usage or
a failed probe (nothing staged), `2` `stage` refused a path, `3` a target is unmerged or carries
conflict markers.

## spur workflow commit-guard-start

| Flag | Description |
|---|---|
| `--run <id>` | Run id the snapshot belongs to |

## spur workflow commit-guard-stage

| Flag | Description |
|---|---|
| `--run <id>` | Run id whose tree-start snapshot partitions the paths |
| `--base <sha>` | Diff base (default: the snapshot HEAD) |

## spur workflow commit-guard-check

| Flag | Description |
|---|---|
| `--run <id>` | Run id whose tree-start snapshot defines "written by this run" |
| `--base <sha>` | Diff base (default: the snapshot HEAD) |

## See also

- [Daily development workflow](./daily-development-workflow.md) — pipelines in the loop
- [task](./task.md) — the entity the task pipeline drives

<!-- Provenance (invisible)
Generated: 2026-09-11 via the kk-itc-generating three-reference merge.
References: live spur CLI --help output (authoritative; snapshots: workflow.txt + verbs/workflow_*.txt) >
docs/help carry-over (accuracy) > DeepWiki TOC (structure signal only).
Verified: every command, verb, and flag above matches the live snapshots.
-->

## spur workflow status

```
spur workflow status [--json] [--json-envelope]
```

Report the workflow catalog, validity, layers and latest retained run when available.
The default operation is read-only. Unavailable evidence is reported explicitly.

| Flag | Description |
|---|---|
| `--json` | Emit the structured `nounStatus` report as JSON |
| `--json-envelope` | Wrap JSON in the standard output envelope |
