# spur workflow

> Validate and execute workflow YAML files. Declare multi-step pipelines as state machines
> (kind: `state-machine`) or transition-flows — `task-pipeline.yaml` runs the standard single-task
> pipeline, `feature-dev.yaml` runs a whole feature, `idea-pipeline.yaml` and `wrapup-pipeline.yaml`
> own ideation and post-execution phases. Backed by `@gobing-ai/ts-dual-workflow-engine`
> via `WorkflowAppService` (embedded-schema injection for validate/run parity — ADR-style task 0431).

## Subcommands

| Subcommand | Description |
|---|---|
| `status` | Read-only noun readiness report |
| `validate <file>` | Validate a workflow definition (schema + semantic) |
| `show <file>` | Render a workflow definition as a fenced mermaid FSM diagram (read-only) |
| `run <file>` | Execute a workflow definition |
| `continue [run-id]` | Resume a paused (HITL) workflow run |
| `list` | List available workflow YAML files across project + global layers |
| `trace [run-id]` | Show persisted workflow run history (or follow a live run) |
| `progress <run-id>` | Project a run's structured progress: current state, per-action attempts, candidate next transitions |
| `summary` | Measured execution summary of runs (per-stage time, wait, tool calls, tokens) or a batch roll-up |
| `profile <workflow>` | Per-node step profile of a workflow's last N runs with the cache-window flags (read-only) |
| `cost` | Per-workflow wall-clock/cost from real (terminal, non-dry) runs; with `--budget`, the pipeline budget gate |
| `proposals` | List RSI evolution proposals from the typed queue (`evolution_proposals`) |
| `proposal-ingest` | Validate, SIM-check, dedupe and persist proposals from a JSON file |
| `memory` | Query Self-Improvement Memory: promoted and negative trials plus active cooldowns |
| `trial-record` | Record an evaluation trial and move its proposal status/cooldown |
| `cancel <run-id>` | Cancel a single non-terminal run by id (mark as failed; SIGTERM async worker when live) |
| `clean` | Housekeeping: finalize stale non-terminal runs **and** reclaim retained run logs |
| `inline <op>` | Host-inline run lifecycle transport for the inline pipeline driver (begin, trace, close, decide, persist-out/check, dispatch) |
| `commit-guard-start` / `commit-guard-stage` / `commit-guard-check` | Run-scoped commit guard: stage only the paths this run wrote (the nested `commit-guard <op>` spelling was removed in 1290) |

## spur workflow validate

```
spur workflow validate [options] <file>
```

| Argument | Description |
|---|---|
| `file` | Workflow YAML file |

| Flag | Description |
|---|---|
| `--no-schema` | Skip JSON schema validation (semantic checks still run) |
| `--json` | Output machine-readable JSON |

Loads the definition with the same **embedded schema map** the CLI injects for published
`@gobing-ai/spur/schemas/...` refs, so `validate` does not depend on a resolvable
`node_modules/@gobing-ai/spur` (CI cwd / compiled binary safe).

A workflow may declare YAML `extensions.actions` / `extensions.guards` (relative module paths
next to the workflow file). `validate`, `run` (incl. `--dry-run`), and `continue` load those
modules onto the engine host before any step (0533/D4). The declaration is the trust gate;
a missing or mis-shaped module, an absolute path, or `..` fails the command before any step.

Semantic validation also checks HITL decision policy (0911): `decision` is legal only on
`hitl.confirm`/`hitl.select`; `mode: evidence` is rejected in `pause: true` states/nodes, allows
one evidence action per state/node, requires existing producer nodes and valid select choices,
and rejects unknown decision keys/modes. Details: [CLI contracts](../design/cli-contracts.md#explicit-decision-modes-task-0911).
The `decision-routing-example.yaml` walkthrough was retired from the catalogue (task 0946, D64 §10);
the file survives as a test fixture (`packages/app/tests/services/fixtures/`). Bundled workflows
already ship `mode: never` on their human gates; a local override copies them
into `.spur/workflows/` (no hot reload — restart the process after config or YAML changes).

### Example

```bash
spur workflow validate .spur/workflows/basic.yaml --json
# → { "ok": true, "valid": true, "workflow": { "kind": "state-machine", "name": "basic", ... } }
```

## spur workflow show

```
spur workflow show [options] <file>
```

| Argument | Description |
|---|---|
| `file` | Workflow YAML file |

| Flag | Description |
|---|---|
| `--format <name>` | Projection to render: `mermaid` (default) or `todo` |
| `--json` | Output machine-readable JSON |

Render a workflow definition: mermaid FSM diagram (default) or declared-step todo checklist.
Read-only — never executes the definition.

## spur workflow eval

```
spur workflow eval [options] [pipelines...]
```

| Option | Description |
|---|---|
| `--fixture <name>` | Fixture template to run (repeatable; overrides `--split`) |
| `--split <selection>` | Manifest stratum to run: `tuning` \| `holdout` \| `all` (default: `all`) |
| `--runs <n>` | Runs per pipeline for variance (1-20, default 1) |
| `--label <name>` | Label recorded on the report (default: `run`) |
| `--keep` | Retain the run worktree and report its path |
| `--dry-run` | Print the resolved plan and create nothing |
| `--improvement-request <path>` | Service one sealed workflow-eval measurement request and publish its receipt; exclusive with pipelines, `--fixture`, `--split`, `--runs`, `--label`, `--keep`, `--dry-run` |
| `--json` | Machine-readable report |

## spur workflow promote-check

```
spur workflow promote-check [options]
```

| Option | Description |
|---|---|
| `--candidates <path>` | Candidate record (default: `config/workflow-candidates.json`) |
| `--workflows-dir <dir>` | Workflow definitions (default: `config/workflows`) |
| `--db <path>` | Project database (default: `.spur/spur.db`) |
| `--now <iso>` | Clock override for deadline evaluation |
| `--json` | Machine-readable report |

## spur workflow promote-evaluate

```
spur workflow promote-evaluate [options] <id>
```

| Option | Description |
|---|---|
| `--candidates <path>` | Candidate record (default: `config/workflow-candidates.json`) |
| `--workflows-dir <dir>` | Workflow definitions (default: `config/workflows`) |
| `--db <path>` | Project database (default: `.spur/spur.db`) |
| `--now <iso>` | Clock override for the measurement window |
| `--eval-report <path>` | Candidate `spur workflow eval --json` report (supplies `holdoutPassRate`) |
| `--baseline-eval-report <path>` | Baseline `spur workflow eval --json` report |
| `--json` | Machine-readable report |

## spur workflow promote-resolve

```
spur workflow promote-resolve [options] <id>
```

| Option | Description |
|---|---|
| `--decision <decision>` | `promote`, `retire` or `hold` (required) |
| `--candidates <path>` | Candidate record (default: `config/workflow-candidates.json`) |
| `--workflows-dir <dir>` | Workflow definitions (default: `config/workflows`) |
| `--json` | Machine-readable report |

## spur workflow run

```
spur workflow run [options] <file>
```

| Argument | Description |
|---|---|
| `file` | Workflow YAML file |

| Flag | Description |
|---|---|
| `--run-id <id>` | Persisted run id for the workflow run |
| `--vars <json>` | Per-run variable overrides as a JSON object, e.g. `'{"taskId":"0042"}'` |
| `--from <state-id>` | Start a **fresh** run at this state/node (which must be declared `startable: true`) instead of the entry point |
| `--from-run <run-id>` | With `--from`: inherit the source run's effective vars (engine-internal `__*` keys excluded) and record lineage |
| `--dry-run` | Validate and walk transitions without executing actions |
| `--async` | Start the run in a detached background process; return the run id immediately |
| `--no-plan` | Suppress the run-start plan preview (synchronous human runs only) |
| `--quiet` | Suppress plan and per-step progress; keep the final summary |
| `--silent` | Suppress all routine output; errors still set a non-zero exit status |
| `--verbose` | Include transitions and correlation diagnostics (implies `--detail full`) |
| `--detail <level>` | Human detail: `minimal` \| `invocation` (default) \| `full` |
| `--trace-file` | Append a redacted schema-versioned JSONL trace under `.spur/workflow/` |
| `--no-log` | Opt out of writing the consolidated `.spur/run/<RUNID>.log` (written+retained by default) |
| `--no-summary` | Skip the terminal execution summary `.spur/run/<RUNID>-summary.{md,json}` and the `summaryFile` field (propagates to `--async`; 1146 AC3) |
| `--steer` | Accept in-process steering commands on stdin at declared action boundaries (sync only) |
| `--json` | Output machine-readable JSON |

`run` pre-loads the workflow with the **same embedded-schema options as `validate`**, then
hands the loaded def to the engine — so validate/run share one `$schema` resolution contract
and do not fall through to a stale published package path under ancestor `node_modules`.
YAML `extensions.*` use that same load path (see `validate` above).

When no `agent` is set in `--vars`, `agent.default` from `.spur/config.yaml` is injected so
pipeline `agent.run` stages pick up the project default. The `--agent` value-semantics contract
(one rule, executor precedence chain, `implementAgent` override) lives in
[cross-cutting.md](../../plugins/sp/skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface);
precedence: explicit `--vars '{"agent":…}'` → pinned workflow var → `agent.default`.

### Examples

```bash
spur workflow run .spur/workflows/basic.yaml
spur workflow run .spur/workflows/task-pipeline.yaml --vars '{"wbs":"0089"}'
spur workflow run .spur/workflows/basic.yaml --dry-run --json
spur workflow run .spur/workflows/task-pipeline.yaml --async          # detached worker
spur workflow run .spur/workflows/task-pipeline.yaml --async --json    # machine-readable run id
spur workflow run .spur/workflows/basic.yaml --quiet
spur workflow run .spur/workflows/basic.yaml --verbose --trace-file
```

> **`--vars` takes a JSON object** — there is no `--var key=value` form. Correct:
> `--vars '{"wbs":"0089"}'`. Wrong: `--var wbs=0089` (errors at the commander boundary).
>
> **`--vars` values must be strings** — arrays/objects get rejected. To pass a list, encode it
> as a JSON string: `--vars '{"tasks":"[\"0042\",\"0043\"]"}'`.
>
> **Output exclusivity:** `--quiet` and `--verbose` cannot combine (exit `2`); `--silent`
> cannot combine with either. `--steer` cannot combine with `--json` or `--async` (exit `2`).

### Run + observability (synchronous human runs only)

Before executing, prints a **run-start plan preview** (`plan: <state> → … → <terminal>`,
parsed from the definition) and then streams **live per-step progress** from the workflow
EventBus. Preview and live progress are **suppressed under `--json`** and on the detached
**`--async` path** (use `spur workflow trace`). `--no-plan` suppresses only the preview.

By default a consolidated log is written to `.spur/run/<RUNID>.log` and retained after the run
(subject to `workflows.logRetentionDays`); pass `--no-log` to skip it (propagates to `--async`
workers).

### `--async` worker

`--async` starts the run in a detached background process (session/process-group leader)
and returns the run id immediately. The worker self-records its pid onto the run row;
`spur workflow cancel` SIGTERMs the worker group when live. Monitor with
`spur workflow trace <run-id>` (optionally `--follow`).

### JSON shape (dry-run or completed)

```json
{
  "runId": "4fa7a9a1-...",
  "workflowName": "basic",
  "mode": "state-machine",
  "status": "done",
  "finalState": "done",
  "transitionsTaken": 3,
  "reason": null,
  "summaryFile": ".spur/run/4fa7a9a1-...-summary.md"
}
```

**Pass/fail:** `status` is authoritative. `done` → exit 0; `failed` / `paused` / other non-done
→ non-zero. Workflows may declare `failureStates` (a subset of `terminalStates`); landing in one
finalizes as `status: "failed"` with `reason: "terminal:<state>"` and `finalState` set to that
terminal. Without `failureStates`, every terminal still reports `status: "done"` (backward
compatible). Use `finalState` only to see *which* terminal was reached after checking `status`.

**Execution summary (1146 R1 / 1448):** a run or `continue` that settles `done` or `failed` writes
`.spur/run/<runId>-summary.md` (plus `.json` when measured) into the run's launch project and adds
`"summaryFile": ".spur/run/<runId>-summary.md"` to the JSON result. Dry runs, pauses, interruptions and
summary write failures omit the field, and `--no-summary` skips both the files and the field; the status and exit code never change. Roll up the `.json` receipts
with `spur workflow summary --rollup`.

**Run-scoped artifacts:** non-entity-scoped files under `.spur/run/` are often prefixed with the
run id (e.g. `.spur/run/<runId>-…`). `__runId` is injected by every `spur workflow run`. Entity-scoped
paths (`.spur/run/<wbs>-*`) are unchanged.

## spur workflow continue

```
spur workflow continue [options] [run-id]
```

| Argument | Description |
|---|---|
| `run-id` | Run ID to resume (default: the most recent paused run) |

| Flag | Description |
|---|---|
| `--yes` | Skip the CLI resume confirmation only (does **not** set the HITL gate answer) |
| `--force` | Proceed with resume even if workflow definition drift is detected |
| `--answer <yes\|no\|cancel>` | Inject a HITL gate answer into resume vars before guards re-evaluate (0433): the value lands in the pending gate's answer var (`options.var`, else `__hitlAnswer`; 0932 R2). Does **not** imply `--yes`. Invalid values exit `2`. Required for headless (`--json` / non-TTY) resumes (0901 R3). |
| `--answer-text <text>` | Answer a pending `hitl.input` gate with free text (H1 R27): the text lands in the gate's answer var (`options.var`, else `__hitlInput`) before guards re-evaluate. Mutually exclusive with `--answer` (exit `2`); each answer flag is validated against the pending gate kind, so a mismatch exits `2` with the run still paused. Counts toward the headless guard (0901 R3); forwarded by `--async`. |
| `--async` | Detach the resume into a background worker process and report started/failed after the worker claims the run (0901 R4). |
| `--wait` | Poll a daemon-waited external job in this process until it settles, then resume (D94 R3). Contradicts `--async` (exit `2`). |
| `--no-log` | Skip writing the consolidated run log for the resumed run (0901 R6). |
| `--no-summary` | Skip the terminal execution summary and the `summaryFile` field for the resumed run (1146 AC3). |
| `--json` | Output machine-readable JSON |

Resume a paused (HITL) run. Omit `run-id` to discover the most-recent paused run and confirm
(skipped with `--yes`). Headless `hitl.confirm` often persists a default `no` before pause —
use `--answer yes|no|cancel` to override that value on resume. `--yes` and `--answer` are
distinct concerns. Continue re-resolves the workflow file and loads the same YAML `extensions.*`
onto the host before guards re-evaluate (0533/D4).

### Example

```bash
spur workflow continue                         # resume most recent paused run (may prompt)
spur workflow continue <run-id>                # resume a specific run
spur workflow continue --yes                   # skip CLI confirm only
spur workflow continue <run-id> --yes --answer yes   # approve a headless-persisted no
spur workflow continue <run-id> --yes --answer no
spur workflow continue --answer yes --json     # still prompts if run-id omitted and no --yes
```

## spur workflow list

```
spur workflow list [--json]
```

| Flag | Description |
|---|---|
| `--json` | Output machine-readable JSON |

List available workflow YAML files across project (`.spur/workflows/`) and global
(`~/.config/spur/workflows/`) layers, grouped by source.

### JSON shape

```json
{
  "layers": [
    { "id": "project", "path": ".../.spur/workflows" },
    { "id": "global", "path": "~/.config/spur/.spur/workflows" }
  ],
  "entries": [
    { "name": "basic", "kind": "state-machine", "valid": true, "path": "basic.yaml", "source": "project" }
  ],
  "totalFiles": 8
}
```

### Bundled workflows (project `.spur/workflows/` after `spur self init`)

| Workflow | Purpose |
|---|---|
| `basic.yaml` | Canonical implement → soft-check → fixall → done loop |
| `task-pipeline.yaml` | Task execution pipeline (precheck → … → verify → record → done) |
| `feature-dev.yaml` | Feature umbrella pipeline |
| `idea-pipeline.yaml` | Front-half planning: idea → feature + AC + task batch (`/sp:dev-idea`, `/sp:dev-plan`) |
| `wrapup-pipeline.yaml` | Post-execution wrap-up |

(The `decision-routing-example.yaml` authoring sample was retired from the catalogue by task 0946,
D64 §10; it remains as a decision-policy test fixture under `packages/app/tests/services/fixtures/`.)

## spur workflow trace

```
spur workflow trace [options] [run-id]
```

| Argument | Description |
|---|---|
| `run-id` | Run ID for per-run timeline detail; any unique prefix resolves (an exact id wins, an ambiguous prefix lists up to 20 candidates, an absent one reports `Run not found`) |

| Flag | Default | Description |
|---|---|---|
| `--workflow <name>` | — | Filter by workflow name |
| `--status <status>` | — | Filter by status: `done` \| `failed` \| `running` |
| `--since <iso-date>` | — | Filter runs started on or after this date |
| `--last <n>` | `20` | Limit results |
| `--view <name>` | — | Projection view for `<run-id>`; the only view is `progress` (same output as the hidden `workflow progress <run-id>`; requires `run-id`, not with `--follow`/`--output`) |
| `--follow` | — | Replay timeline and poll until terminal (requires `run-id`; human stream, not with `--json`) |
| `--poll <ms>` | `1000` | Follow polling interval (min `50`) |
| `--output` | — | With `--follow`: stream `.spur/run/<RUNID>.md` instead of the DB timeline |
| `--timeout <ms>` | — | With `--follow`: bound the wait; on expiry print a checkpoint line (run ID, last status, elapsed) and exit `1` without cancelling the run |
| `--json` | — | Output machine-readable JSON |

No argument: list recent runs (default last 20, newest first). With `<run-id>`: per-run timeline
of state entries, transitions, and action executions.

### Follow examples

```bash
spur workflow trace <run-id> --follow            # stream until terminal
spur workflow trace <run-id> --follow --poll 500
spur workflow trace <run-id> --follow --output   # tail the consolidated run log
spur workflow trace <run-id> --follow --timeout 600000  # bounded wait; timeout never cancels the run
```

### Progress view

`spur workflow trace <run-id> --view progress` and its hidden alias share a renderer.
Each JSON projection records its own `projectedAt` timestamp. Alias removal is tracked under C7-b.

```
spur workflow trace <run-id> --view progress [options]
```

| Argument | Description |
|---|---|
| `run-id` | Run ID to project |

| Flag | Description |
|---|---|
| `--json` | Output machine-readable JSON |

Read-only projection of one run's execution progress: the current state, every declared
action with its recorded attempts, the candidate next transitions, recorded artifacts, and
any projection diagnostics. The projection is derived entirely in `packages/app`
(`projectWorkflowProgress`); this verb renders it and adds no projection logic of its own.

`--json` emits that projection verbatim (schemaVersion, runId, workflow, status,
definitionDigest, currentState, states, transitions, artifacts, nextTransitions,
diagnostics, projectedAt). Human mode renders the same object.

A running or incomplete run exits `0`: values the run has not answered yet print as
`unknown` and the projection's `diagnostics` name what is missing. An **unknown run id**
exits `1` with `Run <run-id> not found.` (NOT_FOUND under `--json-envelope`) — never an
empty success.

### Example

```bash
spur workflow trace <run-id> --view progress --json
```

## spur workflow progress

Compatibility alias for `spur workflow trace <run-id> --view progress`.

| Flag | Description |
|---|---|
| `--json` | Output the progress projection as JSON |

## spur workflow summary

```
spur workflow summary (--progress <[label=]file>... | --rollup <[label=]file>...) [--transcript <path>] [--since <iso>] [--markdown]
```

| Flag | Description |
|---|---|
| `--progress <[label=]file>` | `spur workflow trace <run-id> --view progress --json` output of a run (repeatable) |
| `--rollup <[label=]file>` | Close-written `.spur/run/<run>-summary.json` (repeatable; excludes `--progress`) |
| `--transcript <path>` | Transcript JSONL path (default: the active host session) |
| `--since <iso>` | Measure from this instant |
| `--markdown` | Render the Markdown table instead of JSON |

The measured execution summary `/sp:dev-run` and `/sp:dev-run --all` print: the host transcript
windowed by each state visit's attempt timestamps, per stage time, operator wait, tool calls,
tokens (total / non-cached) and the actor split, with driver overhead as its own row. `--rollup`
renders one row per run plus the batch total (and the wall span when runs overlap). Without a host
transcript, engine stage times and gate time remain available; tokens, tool calls and actor timing
are unmeasured, and time outside stage windows is labelled unattributed. An explicitly requested
unavailable transcript returns `n/a`, exit `0`. Exit `2`: usage error, untimed progress or unreadable input.
Absorbed from the retired `run-summary` plugin script (script-absorption PR-6).

## spur workflow profile

```
spur workflow profile <workflow> [--last <n>] [--window <sec>] [--spur-bin <cmd>] [--json]
```

| Argument | Description |
|---|---|
| `workflow` | Workflow name |

| Flag | Description |
|---|---|
| `--last <n>` | Number of recent done runs to sample (default 20) |
| `--window <sec>` | Cache window W in seconds (default 300) |
| `--spur-bin <cmd>` | spur invocation for the trace reads (default: this spur) |
| `--json` | Output machine-readable JSON |

Read-only per-node step profile for `sp:spur-doctor`, built from `spur workflow trace`: per node and
action kind the run count, executions, p50/max `durationMs`, p50 idle gap, session mode and
`cacheHit` p50 with coverage, plus the ADR-115 cache-window flags (`step-over-window`,
`resume-after-idle`, `resume-cold-cache`, `agent-run-over-2w`). Unknown evidence is `?`/`null`,
never `0`. Exit `0` profile produced, `1` a spur call failed or its JSON did not parse.

## spur workflow cost

```
spur workflow cost [--workflow <name>]... [--by-state] [--include-bookkeeping] [--since <YYYY-MM-DD>] [--budget <file>] [--measured-file <json>] [--json]
```

| Flag | Description |
|---|---|
| `--workflow <name>` | Restrict to a workflow (repeatable) |
| `--by-state` | Report per-state rows instead of per-workflow rows |
| `--include-bookkeeping` | Keep bookkeeping workflows in the default cohort |
| `--since <YYYY-MM-DD>` | Only runs created on/after this UTC date |
| `--budget <file>` | Run the pipeline budget gate against this budget file |
| `--measured-file <json>` | With `--budget`: read measured values from this file instead of the DB |
| `--json` | Output machine-readable JSON |

Per-workflow wall-clock and cost from REAL (terminal, non-dry) runs in `.spur/spur.db`; the
default cohort is every definition in `.spur/workflows/` minus bookkeeping workflows. Unknown
measurements render as `null`, never `0`. With `--budget <file>` the command runs the
per-pipeline budget gate instead (measured-file requires budget): exit `1` on any over-budget,
missing-budget, or silent-raise failure. `--json` emits the byte-stable baseline payload
(workflow + state rows, key-sorted). Absorbed from the retired `real-run-cost` and
`pipeline-budgets` scripts (script-absorption PR-9); workflow-promotion keeps its own
selected-run replay query and is not served by this aggregate payload.

## spur workflow proposals

```
spur workflow proposals [--status <status>]... [--target <path>] [--limit <n>] [--json]
```

| Flag | Description |
|---|---|
| `--status <status>` | Filter by status (repeatable): `queued`, `evaluating`, `promoted`, `pr-opened`, `rejected`, `reverted`, `suppressed` |
| `--target <path>` | Filter by `target_path` |
| `--limit <n>` | Max rows (default 100) |
| `--json` | Output machine-readable JSON (the row array) |

Lists the typed proposal queue in `.spur/spur.db`, newest `updated_at` first. Rows are written by
`proposal-ingest`, never by hand. An unknown `--status` exits `1` with `VALIDATION_FAILED`.

## spur workflow proposal-ingest

```
spur workflow proposal-ingest --file <json> [--json]
```

| Flag | Description |
|---|---|
| `--file <json>` | Proposal payload: an array, or `{"proposals": [...]}` |
| `--json` | Output machine-readable JSON (`inserted` / `updated` / `suppressed`) |

Ingests the JSON proposals `history-anatomy` and `sp:spur-doctor` emit alongside their Markdown
reports. Every item is validated (`source`, `findingKey`, `targetSurface`, `targetPath`,
`autonomyTier` 0..3, non-empty `hypothesis`, object `expectedDelta`, optional `evidenceRef` and
`overrideHypothesis`) **before any write**, so one invalid item exits `1` with `VALIDATION_FAILED`,
zero rows, and the offending `proposal <index>: <field>`. Valid items then land in one
all-or-nothing batch: an active `(findingKey, targetPath)` proposal is updated in place
(`evidenceRef` + `updatedAt`), and SIM suppression skips an item whose target is inside an active
cooldown (`sim-cooldown`) or whose hypothesis already failed for that target
(`sim-repeat-negative`). `overrideHypothesis: true` clears suppression only when the hypothesis
differs from every prior negative one. Missing `--file` exits `2` (usage).

## spur workflow memory

```
spur workflow memory [--finding-key <key>] [--target <path>] [--limit <n>] [--json]
```

| Flag | Description |
|---|---|
| `--finding-key <key>` | Dedupe key to look up |
| `--target <path>` | `target_path` to look up |
| `--limit <n>` | Max rows per list (default 200) |
| `--json` | Output machine-readable JSON (`positiveTrials`, `negativeTrials`, `cooldowns`, `cooldownActive`, `cooldownUntil`) |

The Self-Improvement Memory read: prior `promoted` / `pr-opened` trials with their hypothesis and
measured delta as prior-success guidance, prior `rejected` / `reverted` / `error` trials with their
hypothesis and root cause, plus every active cooldown. Only the negative trials and cooldowns
drive suppression; a promoted hypothesis never blocks a follow-up proposal. `cooldownActive` /
`cooldownUntil` are meaningful only when both keys are given; with no filters the command lists
every active cooldown, the newest positive trials and the newest negative trials (an empty ledger
returns empty lists, not an error).

## spur workflow trial-record

```
spur workflow trial-record --proposal <id> --outcome <outcome> --delta-file <json> [--root-cause <text>] [--cooldown-hours <n>] [--run-id <id>] [--json]
```

| Flag | Description |
|---|---|
| `--proposal <id>` | Proposal id the trial belongs to |
| `--outcome <outcome>` | `promoted`, `pr-opened`, `rejected`, `reverted`, `error` |
| `--delta-file <json>` | Measured-delta JSON object |
| `--root-cause <text>` | Required for `rejected` / `reverted` / `error` |
| `--cooldown-hours <n>` | Arm a cooldown of `n` hours from now |
| `--run-id <id>` | Evaluation or canary run id |
| `--json` | Output machine-readable JSON (`trial`, `proposal`) |

Records what an evaluation or canary run measured; the trial insert and the proposal's
status/cooldown update are one atomic write. `error` returns the proposal to `queued` because
nothing was learned about the mutation. An unknown `--proposal` exits `1` with `NOT_FOUND`; a
negative outcome without `--root-cause` exits `1` with `VALIDATION_FAILED`; missing required flags
exit `2`.

## spur workflow cancel

```
spur workflow cancel [options] <run-id>
```

| Argument | Description |
|---|---|
| `run-id` | Run ID to cancel |

| Flag | Description |
|---|---|
| `--json` | Output machine-readable JSON |

Cancel a single non-terminal run by id (mark as failed). When an async worker is live,
SIGTERMs the worker process group. For bulk/stale cleanup use `spur workflow clean`.

## spur workflow clean

```
spur workflow clean [options]
```

| Flag | Default | Description |
|---|---|---|
| `--older-than <minutes>` | `30` | Staleness threshold for non-terminal run finalization |
| `--force` | — | Finalize **all** non-terminal runs regardless of age |
| `--logs` | — | Scope to retained run-log reclamation only (skip stale-run finalization) |
| `--dry-run` | — | List what would be cleaned without writing (both scopes) |
| `--json` | — | Output machine-readable JSON |

Housekeeping **two scopes** (unless scoped by flag):

1. **Stale-run finalization** — bulk-finalize orphaned `running`/`pending` runs as `failed`.
2. **Run-log reclamation** — remove retained `.spur/run/<RUNID>.log` files older than
   `workflows.logRetentionDays` in `.spur/config.yaml` (default 30 days). Never touches
   `.spur/workflow/<RUNID>.jsonl` or `*-partial.md`.

## spur workflow persist-out

| Flag | Description |
|---|---|
| `--from <worktree>` | Source worktree |
| `--task-file <path>` | Merged task file whose cited/owned evidence rides along (repeatable) |

WT-4 worktree landing (flat verb since task 1242 flattened the retired `workflow inline` group):
transfer the worktree's run rows, copy its two-file run records and its cited/owned `.spur/run`
evidence into this tree, and write `.spur/run/persist-out.json`. Boot-free — never creates
`.spur/spur.db` in the cwd. Exit codes: `0` persisted, `1` fail closed (a record or external-key
conflict — retain the worktree and reconcile), `2` usage error.

## spur workflow persist-check

| Flag | Description |
|---|---|
| `--from <worktree>` | Worktree about to be removed |
| `--task-file <path>` | Task file whose `<wbs>-` evidence the worktree owns (repeatable) |
| `--run-id <id>` | Run id whose `<run-id>-` evidence the worktree owns (repeatable) |
| `--root <invoke-tree>` | Invoking (main) tree (default: the git common dir parent) |
| `--success-json <path>` | persist-out result to read skips from |

The WT-4 pre-removal assertion: every `.spur/run/` and `.spur/memory/evidence/` file the worktree
owns must exist in the invoking tree with identical bytes. Unowned evidence is counted
(`unowned: N`) and does not block. Exit codes: `0` ok, `1` blocked or divergent, `2` usage error.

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

## Workflow Action and Guard Kinds

**Action kinds** (run by the engine at state entry):

| Kind | Purpose |
|---|---|
| `note` | Human-readable annotation (no side effect) |
| `shell` | Shell command; var interpolation is data, not shell (shell-metachar safe) |
| `agent.run` | Spawn an agent step via `spur agent run` |
| `hitl.confirm` / `hitl.input` / `hitl.select` | HITL gates (pause + answer vars) |
| `event.emit` | Publish to the workflow EventBus |
| `file.exists` / `file.read` / `file.read-into-var` | Filesystem helpers |
| `http.request` | HTTP call helper |
| `rule.check` | Invoke constraint-rule evaluation |

**Guard kinds** (used in `transitions[].guard`):

| Kind | Purpose |
|---|---|
| `shell` | Run a shell command; non-zero exit = guard failed (vars treated as data) |
| `always` | Always allow the transition |
| `never` | Always block the transition |
| `action-ok` | Succeed if the most recent action in the source state succeeded |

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

## See Also

- [Daily Development Guide](./how_to_use_spur_for_daily_software_development.md) — §5.4 Orchestrating
- [End-to-end Workflow Design](../design/e2e-workflow-for-system-development.md) — pipeline contracts, HITL taxonomy
- [Workflow Observability](../design/workflow-observability.md) — `--async` and the live progress stream
- Plugin skill reference: `plugins/sp/skills/spur-cli/references/workflows.md`
- `.spur/workflows/` — project workflow definitions after `spur self init`
- `docs/04_DESIGN.md` — §1.1 `spur workflow` family
