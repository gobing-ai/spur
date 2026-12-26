---
name: spur-cli-workflows
description: "spur-cli noun reference: operate `spur workflow` across its full lifecycle — choose the right execution mode, author state-machine and transition-flow workflows, validate definitions, run them, read run traces, and refine existing flows. Wraps the dual-mode FSM/transition-flow runtime (`@gobing-ai/ts-dual-workflow-engine`)."
see_also:
  - spur-cli
---

# spur workflow — the dual-mode workflow CLI

`spur workflow` runs declarative YAML workflows (powered by `@gobing-ai/ts-dual-workflow-engine`) that
orchestrate a multi-step process — an implement→check→fix loop, an import→validate→transform→write
pipeline, an approval gate. The engine executes **two distinct workflow kinds**, and choosing between
them is the first act of *authoring*. Get the mode right and the rest of authoring follows the
schema; get it wrong and you fight the engine.

Operating a workflow well is a full lifecycle — decide it should be a workflow at all, choose the mode,
author the YAML, validate it, run it, read the trace, tune it, and refine. This skill covers all of it.

## Decide it is a workflow at all — before the mode

The mode gate presumes the process belongs in YAML. That presumption is the more expensive one to get
wrong: a workflow whose nodes are all raw `agent.run` prompts is a descriptive procedure paying a
process spawn per step, and a bounded retry loop written as a paragraph in a skill reference is a
workflow nobody authored. Run the **fit gate** first — a process earns a workflow only when it
replays, branches on a machine-checkable predicate, **and** needs a durable per-run record.

Fit gate, cost model, latency/observability tuning, the node simplicity budget, and the
promote / demote / optimize refactor procedures:
[workflows/workflow-fit-and-tuning.md](workflows/workflow-fit-and-tuning.md).

## Choose the execution mode first

This is the defining decision and has no analogue in `spur rule`. **Every new workflow starts here.**
The engine runs two kinds; they use different schemas, different keys, and a different mental model.
Switching kinds later is a rewrite, not an edit — so decide deliberately and, in `add`, confirm.

```
Is the run defined by ONE "current state" that picks its next state by evaluating
ordered guards, and may loop back on itself (e.g. implement → check → fix → check …)?
        │ yes                                    │ no
        ▼                                        ▼
   state-machine                     Does the run advance through a DAG of nodes,
   (initialState / states[]          each node carrying an action, following edges
    with onEnter|onExit /             forward — fan-out, gates, decisions — and
    top-level transitions[]           rarely looping (e.g. read → validate → write)?
    with guard)                                │ yes
                                               ▼
                                      transition-flow
                                      (initialNode / nodes[] typed
                                       action|gate|parallel|decision with action /
                                       edges[] with condition)
```

**Discriminator table** (lifted from the two JSON schemas — authoritative, not heuristic):

| Question | → `state-machine` | → `transition-flow` |
| -------- | ----------------- | ------------------- |
| Mental model | One current state; guard-driven next-state | DAG of nodes advancing along edges |
| Where actions live | On states: `onEnter` / `onExit` | On nodes: `node.action` |
| Branching | Ordered `transitions[]` + `guard` (first pass wins) | `edges[]` + `condition` (first pass wins); unconditional edges allowed |
| Loops / retries | **Natural** — a transition points back to a prior state | Possible but DAG-oriented; loops are awkward |
| Node typing | none (states are untyped) | `type: action\|gate\|parallel\|decision` |
| Required keys | `name, initialState, states, transitions` | `kind, name, initialNode, nodes, edges` |
| `kind` field | optional (defaults to state-machine) | **required** — `kind: transition-flow` |
| Canonical example | implement→check→fix loop (`task-pipeline.yaml` — quality-gate hop with bounded fixall) | read→validate→transform→write pipeline |

**Heuristic:** loops / retries / one-active-state → **state-machine**; pipeline / fan-out / action-per-node → **transition-flow**.

When intent is ambiguous, default to **state-machine** (the simpler, default kind) and say so — but
in `add`, surface the recommendation **with its reason and the rejected alternative**, and confirm
before authoring. Full procedure: [workflows/authoring-workflows.md](workflows/authoring-workflows.md).

## When to use

Use this skill to:

- **Decide fit** — judge whether a process should be a workflow at all or stay a descriptive
  procedure / checklist, and tune an accepted one for latency and legible traces.
  → workflows/workflow-fit-and-tuning.md
- **Author a workflow** — turn a described process into a validated, dry-run-verified YAML definition
  in the right mode. → authoring-workflows.md
- **Validate before trusting** — schema + semantic-check a workflow file (references, terminal
  reachability, template vars, and since 0911 the HITL decision policy: `decision` only on
  `hitl.confirm`/`hitl.select`, evidence mode banned in `pause: true` states/nodes, one evidence
  action per state/node, existing producer nodes, valid select choices) before running it.
- **Run a workflow** — execute a definition and read its run trace (states/nodes entered, transitions
  taken, terminal status).
- **Refine an existing workflow** — fix a stuck guard, add a state/node, retune `iterationBound`,
  re-scope variables / `env.allow`, with the smallest change. → workflows/operations.md
- **Refactor across the prose/YAML boundary** — promote a descriptive procedure into a workflow,
  demote a workflow back to prose, or optimize an accepted one for latency.
  → workflows/workflow-fit-and-tuning.md
- **Extend the engine** — register a custom action/guard runner or a trust-gated extension module when
  the built-ins (`note`, `shell`, `always`, `action-ok`) fall short. → workflows/validation-and-extension.md

## Operations

The skill's logic divides by **whether the LLM adds value**:

- **Direct CLI** (`validate`, `run`, `list`, `trace`, `progress`, `summary`, `profile`, `cost`, `continue`, `cancel`, `clean`) — deterministic,
  single-verb commands. Run them straight. A slash-command wrapper would only forward flags and add
  drift; **there is no command for these — use the CLI**. The skill still drives them in natural
  language (interpreting a failed validate, reading a run trace).
- **Agent-driven** (`add`, `refine`) — convert fuzzy human intent into a reliable sequence the CLI
  cannot express as one verb. `add` chooses the mode and authors a new workflow; `refine` tunes an
  existing one. These are the operations worth a slash command, and the skill owns all their logic.
  Full procedures: [workflows/operations.md](workflows/operations.md).

| Operation | Backed by | Input | Output (done-when) |
| --------- | --------- | ----- | ------------------ |
| `status` | `spur workflow status` (CLI) | `[--json] [--json-envelope]` | Read-only catalog status: total/valid/invalid workflows by layer and latest run when a safe DB is available |
| `validate` | `sp_workflow_validate` (MCP) — CLI fallback: `spur workflow validate <file> --json` | `<file> [--no-schema]` | Schema + semantic verdict |
| `show` | `sp_workflow_show` (MCP) — CLI fallback: `spur workflow show <file> --json` | `<file> [--format <mermaid\|todo>] [--json]` | Rendered definition: the FSM diagram or the declared-step checklist |
| `run` | `sp_workflow_run` (MCP) — CLI fallback: `spur workflow run <file> --json` | `<file> [--run-id <id>] [--vars <json>] [--dry-run] [--async] [--no-plan] [--quiet/--silent/--verbose] [--detail <level>] [--trace-file] [--no-log] [--no-summary] [--steer]` | Terminal state reached (sync) or run started (async); trace readable |
| `continue` | `sp_workflow_continue` (MCP) — CLI fallback: `spur workflow continue [run-id] --json` | `[run-id] [--yes] [--answer <yes\|no\|cancel>] [--answer-text <text>] [--async] [--no-log] [--no-summary]` | Resume a paused or interrupted run (omit id -> most recent resumable); `--answer` injects a confirm/select gate answer and `--answer-text` supplies input-gate text (H1 R27) or a host-work-item JSON receipt path, both before guard re-evaluation; one of them is required headless (0901 R3) and each is validated against the pending gate kind; `--async` detaches the resume (0901 R4) |
| `cancel` | `sp_workflow_cancel` (MCP) — CLI fallback: `spur workflow cancel <run-id> --json` | `<run-id>` | Single non-terminal run marked failed (SIGTERM async worker when live) |
| `clean` | `spur workflow clean` (CLI) | `[--older-than <min>] [--force] [--logs] [--dry-run]` | Bulk-finalize stale `running`/`pending` runs as failed **and** reclaim retained run logs older than `workflows.logRetentionDays` (30d default) |
| `list` | `sp_workflow_list` (MCP) — CLI fallback: `spur workflow list --json` | — | Available workflow **YAML definition files** (not run records) |
| `trace` | `sp_workflow_status` (MCP) — CLI fallback: `spur workflow trace [run-id] --json` | `[run-id] [--workflow <n>] [--status <s>] [--since <iso>] [--last <n>] [--follow] [--poll <ms>] [--output] [--timeout <ms>]` | Run history list or per-run timeline |
| `progress` | `spur workflow trace <run-id> --view progress` (CLI; `workflow progress <run-id>` is a hidden alias) | `<run-id>` | The `projectWorkflowProgress` projection for that run — current state, per-action attempts, candidate next transitions, diagnostics. Read-only; the verb renders, `packages/app` derives. Unknown run id exits 1 with `Run <id> not found.` |
| `summary` | `spur workflow summary` (CLI) | `--progress <[label=]file>`… \| `--rollup <[label=]file>`… `[--transcript] [--since] [--markdown]` | Measured execution summary (per-stage time, wait, tool calls, tokens, actor split) or the batch roll-up `/sp:dev-run --all` prints. `n/a` exit 0 without a transcript; exit 2 on usage or unreadable input |
| `profile` | `spur workflow profile` (CLI) | `<workflow> [--last n] [--window sec] [--spur-bin cmd] [--json]` | Read-only per-node step profile from `spur workflow trace` with the ADR-115 cache-window flags, for `sp:spur-doctor`. Exit 1 when a trace read fails |
| `cost` | `spur workflow cost` (CLI) | `[--workflow <name>]… [--by-state] [--include-bookkeeping] [--since <date>] [--budget <file>] [--measured-file <json>] [--json]` | Real terminal non-dry run measurements, or a budget result; unknown measurements stay null, and each workflow row carries `medianTokenCostUsd` + `costMappedRuns` (the per-run cost ceiling's inputs, 1488). Budget failures exit 1 — a malformed budget file fails closed naming pipeline and field, `wallClockMs` compares the nearest-rank p50, and a `tokenCostUsd` ceiling is enforced only at 5+ cost-mapped runs (otherwise noted `unenforced`). A checkout with no `.spur/workflows` resolves definitions from the bundled config tree |
| `proposals` | `spur workflow proposals` (CLI) | `[--status <s>]… [--target <path>] [--limit <n>] [--json]` | *Plumbing (hidden).* The typed RSI proposal queue (`evolution_proposals`), newest `updated_at` first. An unknown `--status` exits 1 with `VALIDATION_FAILED` |
| `proposal-ingest` | `spur workflow proposal-ingest` (CLI) | `--file <json> [--json]` | *Plumbing (hidden).* Validate-all-then-write ingestion of `history-anatomy` / `spur-doctor` proposals: `{inserted, updated, suppressed}`. One invalid item exits 1 with zero rows; an active duplicate updates in place; SIM suppression (`sim-cooldown` / `sim-repeat-negative`) skips a dead end |
| `memory` | `spur workflow memory` (CLI) | `[--finding-key <k>] [--target <path>] [--limit <n>] [--json]` | *Plumbing (hidden).* Self-Improvement Memory: `{positiveTrials, negativeTrials, cooldowns, cooldownActive, cooldownUntil}`. Query it before proposing again — `positiveTrials[]` are the promoted/PR-opened wins with measured deltas, `negativeTrials[]` the rejected/reverted/errored dead ends; an empty ledger returns empty lists |
| `trial-record` | `spur workflow trial-record` (CLI) | `--proposal <id> --outcome <o> --delta-file <json> [--root-cause <text>] [--cooldown-hours <n>] [--run-id <id>] [--json]` | *Plumbing (hidden).* One atomic trial insert + proposal status/cooldown move. `--root-cause` is required for rejected/reverted/error; `error` returns the proposal to `queued`; unknown id exits 1 NOT_FOUND |
| `persist-out` | `spur workflow persist-out` (CLI) | `--from <worktree> [--task-file <path>]…` | *Plumbing (hidden).* WT-4 landing: copy a worktree's run rows, two-file records and cited/owned evidence into the invoking tree before teardown; exit 1 fail closed (retain the worktree) |
| `persist-check` | `spur workflow persist-check` (CLI) | `--from <worktree> [--task-file <path>]… [--run-id <id>]… [--root <tree>] [--success-json <path>]` | *Plumbing (hidden).* WT-4 pre-removal assertion that the worktree owns no unpersisted durable evidence; exit 0 ok / 1 blocked or divergent / 2 usage |
| `commit-guard-start` | `spur workflow commit-guard-start` (CLI) | `--run <id>` | *Plumbing (hidden).* Fingerprint HEAD and the dirty working files into `.spur/run/<run>-tree-start.json` |
| `commit-guard-stage` | `spur workflow commit-guard-stage` (CLI) | `--run <id> [--base <sha>] [-- <paths…>]` | *Plumbing (hidden).* Stages only paths this run wrote; exit 2 when a listed path is refused, 3 on unmerged/conflict-marked targets |
| `commit-guard-check` | `spur workflow commit-guard-check` (CLI) | `--run <id> [--base <sha>]` | *Plumbing (hidden).* Report working-tree changes this run did not write; stage nothing. The nested `commit-guard <op>` spelling was removed (task 1290) |
| `add` | agent procedure | `"<nl-description>" [--kind <state-machine\|transition-flow>] [--file <path>]` | **Mode chosen (confirmed)** → first reconciled against existing workflows (extend an existing flow rather than duplicate) → YAML authored in real schema shape → **validated AND dry-run** (reaches the expected terminal state) → [add](workflows/operations.md#add) |
| `refine` | agent procedure | `<workflow-file> [--intent "<goal>"] [--dry-run]` | Smallest change meeting the intent, re-validated and re-dry-run; `--dry-run` emits a diff only → [refine](workflows/operations.md#refine) |

`add` and `refine` are not CLI verbs. They compose `validate` + `run` around a generated/edited YAML
definition and both end in the same **validate-and-dry-run** core
([operations.md](workflows/operations.md#sub-procedure-validate-and-dry-run)) so a tuned workflow is
verified exactly like an authored one. They also share the **find-existing-workflow** core
([operations.md](workflows/operations.md#sub-procedure-find-existing-workflow)): `add` runs it up front
(don't duplicate an existing flow), `refine` runs it to locate the target. `add` additionally runs the
**mode-selection gate** before authoring — the one human-in-the-loop step unique to workflows.

## The harness loop (choose → author → validate → dry-run → read trace)

```
choose mode (decision tree above)
        │
        ▼
author YAML — real schema shape for that mode; quote $schema
        │
        ▼
spur workflow validate <file> --json          ← schema + semantic gate
        │
   valid? ──no──▶ read errors → fix the definition → re-validate
        │ yes
        ▼
spur workflow run <file> --dry-run --run-id <throwaway> --json   ← dry-run
        │
   status authoritative for pass/fail? ──no──▶ read trace,
   (done = success; failed = failure)           fix the offending
        │ yes  AND finalState === <expected>    state/node/guard, re-run
        ▼
   trust the workflow
```

**Reader contract (0425):** `status` alone is authoritative for pass/fail. A run that lands in a
declared `failureStates` terminal reports `status: 'failed'` (CLI exit non-zero) even when
`finalState` is a named terminal like `failed` or `cancelled`. Do **not** treat
`status === 'done' && finalState === 'failed'` as a success — that was the pre-0425 silent-success
hazard. Use `finalState` only to identify *which* terminal was reached after `status` has been
checked. Absent `failureStates`, every terminal still finalizes as `done` (backward compatible).

Two signals, two purposes: `validate` proves the definition is *well-formed and self-consistent*;
`run --dry-run` proves it *walks* — reaching the intended terminal state along the intended path
without executing side-effecting actions. A workflow you have not dry-run is a workflow you do not
trust. Always use `--json` when an agent consumes the result.

### Step 1: Validate

```bash
spur workflow validate ./workflows/approval.yaml --json
spur workflow validate ./workflows/import.yaml --no-schema --json   # skip the $schema ref, keep semantic checks
```

`validate` runs the structural Zod schema **and** semantic invariants (referenced states/nodes exist,
terminal states reachable, template vars resolve). A non-zero exit means **not well-formed** — fix the
definition, not the runner.

### Step 2: Dry-run

```bash
spur workflow run ./workflows/approval.yaml --dry-run --run-id dryrun-$(date +%s) --json
```

Prefer **`--dry-run`** so actions are not executed. Use a throwaway `--run-id` so the dry-run does
not collide with a real run (duplicate ids raise `RunCollisionError`). Read **`status` first**
(authoritative for pass/fail), then `finalState` (which terminal). A failed run returns
`status: 'failed'` in the result — it does **not** throw; read the trace
(`spur workflow trace <run-id>`) to find the offending step.

### Step 3: Read the trace and fix

Inspect which states/nodes were entered and which transitions/edges were taken. A run that stalls
short of the expected terminal state points at a guard/condition that never passed, a mistyped target,
or an `iterationBound` exhausted by a runaway loop. Fix the **specific** definition flaw — no drive-by
restructuring — then re-run. Loop until the run reaches the expected terminal state.

### Run output and observability flags

The `run` verb has seven output/observability flags beyond the core `--dry-run`/`--async`/`--no-plan`.
The six human-output flags are ignored under `--json` (machine output stays byte-identical);
`--no-log` applies regardless of output mode (it controls the side-effect log file, not the stdout shape):

```bash
spur workflow run ./workflows/approval.yaml --quiet                # final summary only
spur workflow run ./workflows/approval.yaml --silent               # errors only (non-zero exit on failure)
spur workflow run ./workflows/approval.yaml --verbose              # transitions + correlation diagnostics
spur workflow run ./workflows/approval.yaml --detail minimal       # tersest human output
spur workflow run ./workflows/approval.yaml --trace-file           # persist redacted JSONL trace
spur workflow run ./workflows/approval.yaml --no-log               # opt out of the run record .spur/memory/runs/<RUNID>.md + .state.json
spur workflow run ./workflows/approval.yaml --steer                # interactive steering on stdin
```

- **`--quiet`**, **`--silent`**, **`--verbose`** are mutually constraining: `--quiet` and `--verbose`
  are exclusive (exit `2`); `--silent` cannot combine with either (exit `2`).
- **`--detail <level>`** sets human verbosity: `minimal` (state changes only), `invocation` (default;
  per-step headers), `full` (transitions + correlation). `--verbose` is shorthand for `--detail full`.
- **`--trace-file`** appends a redacted, schema-versioned JSONL trace under `.spur/workflow/`
  for post-run analysis - independent of human/JSON output.
- **`--no-log`** opts out of writing the two-file run record (`.spur/memory/runs/<RUNID>.md` + `.state.json`).
  By default the record is written **and retained** after the run ends; this flag skips it entirely
  (propagates to the `--async` detached worker). No `--keep-log` / delete-by-default exists.
- **`--no-summary`** (run and continue, forwarded to `--async`) skips the terminal execution summary `.spur/run/<RUNID>-summary.{md,json}` and the `summaryFile` result field (1146 AC3).
- **`--steer`** is synchronous and in-process: it cannot combine with `--json` or `--async` (exit `2`).
  It accepts steering commands on stdin at declared action boundaries for interactive control.

## Composition measures and the advisory (0615)

`workflow validate` reports composition findings after structural and semantic validation.
Use the [composition budget posture](workflows/workflow-fit-and-tuning.md) for
warning and error thresholds.

**The two triggers:**

- **Shell measure** — a `shell` action (state hooks `onEnter`/`onExit`; guards are exempt) flags when
  its `command` has **≥6** non-comment units (split on newline and `;`, blank/`#` units skipped).
- **agent.run measure** — a non-slash prompt within budget produces a warning. Any prompt over
  1,000 characters produces an error, including slash-led input.

**How to run it:** it is not a separate command — `spur workflow validate <file> --json` returns
`composition: {findings[]}` on the structurally valid path. A JSON result can have `valid: true`
and still exit 1 if `.composition.findings` contains a `level: "error"` entry. Capture the command
exit status before filtering the JSON. Human mode prints findings to stderr. Findings are derived
from the workflow definition itself
(`extractResolvedWorkflowFacts`, guarded by `composition-baseline.test.ts`); 0775 retired the
suppression snapshot, so every finding is reported — none are suppressed.

**How to read it, and the fix path per defect class:**

- **Shell finding** → pick one of the five recorded owner options from
  `docs/design/workflow-shell-ownership.md`: (a) public `spur` verb (consent-gated),
  (b) application service, (c) least-privilege built-in action kind, (d) workflow-relative external
  extension, (e) deliberately-stays-shell exception (record the reason in the baseline).
- **agent.run finding** → move the operation behind a centralized agent skill or slash command and
  make the action's `input` reference it (ADR-043 preference).

**Enforcement:** Warning-only findings leave `validate` at exit 0. Errors fail validation and the
shared workflow gate. Composition findings do not block `run`, `run --dry-run`, or `continue`.
Resolve authoring failures on the source definition before the project gate and avoid editing
a running definition in place.

## Command surface

```
spur workflow eval            [pipelines...] [--fixture <name>]... [--split <tuning|holdout|all>] [--runs <n>] [--label <s>] [--keep] [--dry-run] [--json]
spur workflow eval            --improvement-request <path> [--json]   # services one sealed workflow-eval measurement request (exclusive with the operands above)
spur workflow promote-check   [--candidates <path>] [--workflows-dir <dir>] [--db <path>] [--now <iso>] [--json]
spur workflow promote-evaluate <id> [--candidates <path>] [--workflows-dir <dir>] [--db <path>] [--now <iso>] [--eval-report <path>] [--baseline-eval-report <path>] [--json]
spur workflow promote-resolve <id> --decision <promote|retire|hold> [--candidates <path>] [--json]
spur workflow validate <file> [--no-schema] [--json]
spur workflow show      <file> [--format <mermaid|todo>] [--json]
spur workflow run      <file> [--run-id <id>] [--vars <json>] [--dry-run] [--async] [--no-plan] [--quiet/--silent/--verbose] [--detail <level>] [--trace-file] [--no-log] [--steer] [--json]
spur workflow continue [run-id] [--yes] [--answer <yes|no|cancel>] [--answer-text <text>] [--async] [--no-log] [--json]
spur workflow cancel   <run-id> [--json]
spur workflow clean    [--older-than <minutes>] [--force] [--logs] [--dry-run] [--json]
spur workflow list     [--json]
spur workflow status   [--json] [--json-envelope]
spur workflow trace    [run-id] [--workflow <name>] [--status <s>] [--since <iso>] [--last <n>] [--follow] [--poll <ms>] [--output] [--timeout <ms>] [--json]
spur workflow trace <run-id> --view progress [--json]   # hidden alias: spur workflow progress <run-id>
spur workflow summary  (--progress <[label=]file>... | --rollup <[label=]file>...) [--transcript <path>] [--since <iso>] [--markdown]
spur workflow profile  <workflow> [--last <n>] [--window <sec>] [--spur-bin <cmd>] [--json]
spur workflow cost     [--workflow <name>]... [--by-state] [--include-bookkeeping] [--since <YYYY-MM-DD>] [--budget <file>] [--measured-file <json>] [--json]
spur workflow proposals  [--status <s>]... [--target <path>] [--limit <n>] [--json]
spur workflow proposal-ingest --file <json> [--json]
spur workflow memory     [--finding-key <k>] [--target <path>] [--limit <n>] [--json]
spur workflow trial-record --proposal <id> --outcome <o> --delta-file <json> [--root-cause <text>] [--cooldown-hours <n>] [--run-id <id>] [--json]
spur workflow persist-out   --from <worktree> [--task-file <path>]...
spur workflow persist-check --from <worktree> [--task-file <path>]... [--run-id <id>]... [--root <tree>]
spur workflow commit-guard-start --run <id>
spur workflow commit-guard-stage --run <id> [--base <sha>] [-- <paths>...]
spur workflow commit-guard-check --run <id> [--base <sha>]
```

`eval` compares pipelines over fixture tasks in a detached run-local worktree and emits one record per
fixture (`verdict`, `split`, `gateOutcomes`, `artifactsWritten`, `tokenCost`, `wallClockMs`, `exitCode`)
plus `runCount`/variance and the `tuningPassRate`/`holdoutPassRate` aggregates (`null`, never `0`, for a
split with no records or a dry run); fixtures resolve from `.spur/templates/pipeline-eval/<name>.md` first, then the
fixture catalog the CLI ships (A94 1413). Fixture selection is `--fixture` (explicit, repeatable) over
`--split tuning|holdout|all` over the `manifest.json` all-set that is the flagless default; a duplicate
name, a bad split, a missing body or a count outside 8–12 is exit `2` before any worktree exists (1486). The three `promote-*` verbs read the project's own
`workflow-candidates.json` record: `check` fails an overdue candidate, a parallel
definition or an unrecorded retirement, `evaluate` fills the verdict from run history, and `resolve`
refuses a decision that contradicts the recorded verdict. `evaluate` is a Pareto gate (1487): it splits
run history into baseline (`startedAt < cutover`) and candidate (`cutover..now`) cohorts, reports
`invariants[]` (cohorts present, verified rate zero-regression, holdout when required, zero validation
errors), `axes[]` (`verifiedWithoutCorrectionRate`, `p50WallClockMs`, `p50TokenCostUsd`, `agentRunCount`
with a 3% noise tolerance and 5% improvement margin) and `missingEvidence[]`; `promote` needs every
invariant passing, no axis regressed and at least one improved, otherwise `delete` names the reason.
`--eval-report` / `--baseline-eval-report` feed `holdoutPassRate` from `spur workflow eval --json`.

- **`--follow`** replays a run timeline and polls persisted state until it becomes terminal. It
  requires a `run-id` (exit `2` without one) and cannot combine with `--json` (exit `2` - it is a
  human streaming mode).
- **`--poll <ms>`** sets the follow polling interval (default `1000`, minimum `50`; exit `2` otherwise).
- **`--timeout <ms>`** (requires `--follow`, positive integer; otherwise exit `1` with `VALIDATION_FAILED`)
  bounds the watch (0930): when the deadline passes before the run is terminal — including the `Run not
  found` registration retry window — the follow prints one checkpoint naming the run id and last observed
  status and exits `1`. A watch timeout never cancels or relaunches the run; resume by re-running the same
  follow command.
- **`--output`** swaps the follow source from the structured DB timeline to the human run record
  (`.spur/memory/runs/<RUNID>.md`, tail -f equivalent), streaming new lines as they land and exiting at
  terminal status. A pre-0925 run with only a legacy `<RUNID>.log` is followed in place (read-only
  fallback). It requires `--follow` and a `run-id`, is a human stream (rejects `--json`), and is
  a **distinct source** — it never interleaves with the DB timeline. If no record file appears (e.g. the
  run was started with `--no-log`), a clear message is printed at terminal status rather than hanging.
  No `spur workflow monitor` verb exists; `--output` is the record-streaming surface.

HITL pause/resume: a run that hits a HITL action pauses; resume with `spur workflow continue [run-id]`
(`--yes` skips confirmation). A headless `hitl.confirm` persists a default `no` before pausing -
use `--answer yes|no|cancel` to inject the operator's gate answer before guard re-evaluation (0433),
or `--answer-text <text>` to answer an input gate with free text (H1 R27). `--answer` is distinct from
`--yes`: `--yes` skips the CLI resume prompt, the answer flags set the HITL gate answer. Answer flags
are validated against the pending gate kind (`--answer` requires a confirm/select gate,
`--answer-text` an input gate or a host-work-item receipt; both together are rejected; a mismatch exits 2 with the run still
paused), and `--answer`/`--answer-text` honor the gate's `options.var` instead of assuming the
default var. 0901: resumes accept interrupted runs too (rerun-enter re-executes the interrupted
node and needs `resumeRerun: true` on the target state); a headless (`--json`/non-TTY) continue
without `--answer` or `--answer-text` is refused (exit 2); `--async` detaches the resume and reports started/failed
after the worker claims the run; resumed runs write the consolidated run log and pass shell
streams through the secret redactor + 64 KiB tail unless `--no-log`. Cancel one live/paused run
with `cancel <run-id>`; bulk-finalize orphans stuck in
`running`/`pending` with `clean` (`--older-than` default 30 minutes, or `--force`).

### Host work-item receipt

When `executor=host` pauses at an `agent.run` stage, perform the returned work item in its launch
workspace, then write a **JSON** receipt file there. Markdown and free-text progress notes are
not receipts. Read the current work item at every pause; use its exact `runId` and `state`, actual
stage timestamps, and paths to the files produced by that stage. Every `files` path must resolve
inside the pinned launch workspace — one outside it (e.g. a sibling-repo artifact) is refused as
`receipt artifact ... outside the pinned launch workspace` and the resume does not advance. The
receipt file itself has the same limit, so a system temp or scratch directory is refused. Create
the receipt directory before writing the file. A complete example shape is:

```json
{
  "runId": "<current-work-item-runId>",
  "state": "implement",
  "executor": "host",
  "outcome": "done",
  "startedAt": "2026-12-08T17:00:00.000Z",
  "finishedAt": "2026-12-08T17:01:00.000Z",
  "files": ["results/0001.json"],
  "reason": null
}
```

Replace the example values with observed values; do not copy its identity, timestamps or artifact.
Save it under `.spur/run/<run-id>/receipts/<state>.json`, then run
`spur workflow continue <run-id> --answer-text <receipt-path> --json` from the same workspace.
For a human approval pause use `--answer yes|no|cancel` instead. A malformed or foreign receipt
is refused without advancing the workflow. The receipt contract is
`packages/app/src/workflow/receipt.ts` (`WorkItemReceipt`, `parseReceipt`, `validateWorkItemReceipt`).

Replay posture (0916): no canonical workflow opts into rerun-enter today — every state relies on
the engine's refusal default, so an interrupted resume into an unmarked state is refused and the
next safe action is the printed status (resume `paused` runs directly; recover crashed `running`
runs via `clean`, which sweeps them to `interrupted`). Enabling `resumeRerun: true` on a canonical
state requires demonstrated repeatability evidence and a conscious update to the replay matrix in
`packages/app/tests/workflow/replay-matrix.test.ts`; mutating steps behind `pause: true` gates are
safe by construction because paused resumes skip-enter.

**Schema resolution parity (0431):** `validate` and `run` both load the workflow through
`WorkflowAppService` with the same `embeddedSchemaOptions()` map the CLI injects for
`@gobing-ai/spur/schemas/...` refs. `run` pre-loads then calls the engine with the loaded def
(not bare `runFile` → node resolution). Schema errors under an embedded map never cite a
`node_modules` path. Prefer a project `agent.default` (or explicit `--vars '{"agent":…}'`) when
redirecting `agent.run` stages (ADR-047).

### `clean` — housekeeping scopes (0429)

`spur workflow clean` is the housekeeping one-liner: it runs **both** scopes unless scoped by flag.

- **Stale-run finalization** (existing): bulk-finalizes orphaned `running`/`pending` runs as `failed`.
  `--older-than <minutes>` (default 30) and `--force` (all non-terminal regardless of age) apply here only.
- **Run-log reclamation** (0429): removes expired `.log` files from `.spur/memory/runs/`
  and legacy `.spur/run/`, using `workflows.logRetentionDays` (default 30 days). Non-terminal
  runs, including paused/interrupted runs, are protected; ownership lookup failures preserve logs.
  The two-file record (`.md` + `.state.json`) and partial handoffs are retained.
- **Checkpoint reclamation**: removes expired terminal checkpoints only when confinement,
  metadata and run-ownership guards pass. Recoverable runs remain protected.
- **Migration** (E71): verified lasting scratch data is preserved and references redirected before
  reclamation. Unsettled imports, live dependencies, malformed files and conflicts retain their sources.
- **`--logs`** scopes to log reclamation and its migration (skips stale-run finalization and
  checkpoint reclamation). `--dry-run` reports without copying or deleting. `--json` returns
  `{ olderThanMinutes, dryRun, cleaned, logs, checkpoints, migration }`; with `--logs`, it returns
  `{ retentionDays, dryRun, reclaimed, failures, migration }`.

## Behavior

This skill behaves as an **author** (choose mode → write a correct definition → prove it runs) feeding
a **pipeline** (validate → dry-run → read trace → refine). It also covers tuning existing workflows and
extending the engine with custom actions/guards. It does not execute the orchestrated *work* itself —
the workflow's actions (`shell`, custom runners) do that; this skill builds and operates the workflow.

## Lifecycle playbook

| Stage | How | Gate / evidence |
| --- | --- | --- |
| **Create** | [Fit gate](#decide-it-is-a-workflow-at-all--before-the-mode), then the composer ladder (ephemeral → `.spur/workflows/` → shared); author per [workflows/authoring-workflows.md](workflows/authoring-workflows.md) | `spur workflow validate <file> --json` clean |
| **Evaluate** | Dry-run, then a real run; `spur workflow profile <workflow> --json` and `cost` for measured spend | [Composition measures](#composition-measures-and-the-advisory-0615) within budget |
| **Triage** | `spur workflow trace <run-id> --json` → the failing node; [workflows/operations.md](workflows/operations.md) for HITL/continue/cancel | Re-run reaches the node and passes |
| **Enhance** | Tune from measured evidence ([workflows/workflow-fit-and-tuning.md](workflows/workflow-fit-and-tuning.md)); judgement steps adopt a catalog `decide` ([decision/lifecycle.md](decision/lifecycle.md) §3) | Before/after `profile` pair |

## Gotchas

1. **`kind` is required for transition-flow, optional for state-machine.** A missing `kind` silently
   parses as state-machine. If you authored flow intent (`nodes`/`edges`) without `kind: transition-flow`,
   validation fails confusingly against the wrong schema. Always set `kind` explicitly for flows.
2. **`$schema` must be quoted** — it starts with `@`, which YAML reserves. Unquoted is a parse error.
   (Same trap as `spur rule`.)
3. **Guard / edge declaration order matters.** The first passing guard (state-machine) or condition
   (transition-flow) wins. Order the specific case before the fallback. Simple shell checks can use
   `action-ok` before an unconditional retry edge; multi-condition gates prefer a **soft status-file
   probe** (always exit 0) with ordered shell guards for PASS / FAIL / exhausted (see
   `task-pipeline.yaml`'s quality-gate hop).
4. **`env.allow` is an allowlist.** `${env.X}` resolves only if `X` is listed under `env.allow`;
   otherwise it resolves empty. A workflow that "loses" an environment value usually forgot to allow it.
5. **Extensions are fail-closed.** The CLI loads YAML-declared extension modules itself
   (`extensions.actions` / `extensions.guards`, resolved relative to the workflow file) — the
   declaration is the gate (0533/D4). A declared-but-missing or mis-shaped module, an absolute
   path, or `..` traversal throws **before any import** — never silently dropped. Library callers
   using `loadWorkflowExtensionsIntoHost` must pass `allowExtensions: true` explicitly. Inline
   `host.registerAction`/`registerGuard` need no flag; only the module loader is gated.
6. **A failed run does not throw.** Action/guard failures come back as `WorkflowRunResult` with
   `status: 'failed'`, preserving the run record. Read the trace; don't expect an exception. (Definition
   errors — schema/semantic/missing-state — *do* throw: `WorkflowValidationError` / `FSMError` / `RunCollisionError`.)
7. **Bound your loops.** A state-machine with a retry cycle needs `iterationBound` or it can run away.
   The driver fails the run with `iteration-bound-exceeded` once the bound is crossed.
8. **`onError` is library/runtime-only for now.** The TypeScript engine supports
   `action.onError ?? workflow.defaultOnError ?? runOptions.onError ?? 'fail'`, but the bundled JSON
   schemas used by quoted `$schema` validation do not yet include `onError` / `defaultOnError`.
   Do not author those fields in normal CLI YAML unless you intentionally validate with `--no-schema`
   and own the compatibility tradeoff.
9. **Do not rely on a workspace `node_modules/@gobing-ai/spur` symlink for schema truth.**
   Validate/run use the embedded map when the CLI provides it. A manual
   `ln -sfn … node_modules/@gobing-ai/spur` is a session workaround, not a fix (0431).
10. **`--answer` does not imply `--yes`.** Omitting `run-id` without `--yes` still prompts to
    confirm which paused run to resume, even when `--answer yes` is set.

## Additional Resources

- [workflows/workflow-fit-and-tuning.md](workflows/workflow-fit-and-tuning.md) — the fit gate
  (workflow vs. descriptive procedure), the per-node cost model, latency and observability tuning,
  the node simplicity budget tied to the frozen ADR-069 measures, and the promote / demote /
  optimize refactor procedures. Read before `add` and before any performance-motivated `refine`.
- [workflows/operations.md](workflows/operations.md) — the operation procedures (validate/run/list/add/refine),
  the shared find-existing-workflow and validate-and-dry-run cores, and the mode-selection gate. The
  entry point for slash-command delegation.
- [workflows/authoring-workflows.md](workflows/authoring-workflows.md) — author a workflow: mode
  selection in depth, per-mode real YAML shapes, built-in actions/guards, template variables, the
  validate-and-dry-run core, expected-terminal-state assertion.
- [workflows/validation-and-extension.md](workflows/validation-and-extension.md) — validate semantics,
  custom action/guard runners, the trust-gated extension loader, and CLI-vs-library capability gaps.
- `@gobing-ai/ts-dual-workflow-engine` README — authoritative library reference (both drivers,
  RunLifecycle, persistence, the full event map, every built-in capability).
- `task-pipeline.yaml` — the canonical state-machine implement→soft-check→fixall loop and
  full production pipeline (status-file branching, `qualityGateMaxFixAttempts`, quality gate,
  HITL, verify, record); copy real shapes from here.

## Platform Notes

### Claude Code

Run `spur workflow` via the Bash tool. During development the CLI entry is a `.ts` file that runs only
under Bun: `bun run apps/cli/src/index.ts workflow validate <file> --json`. The installed `spur` binary
works once built.

### Codex / OpenClaw / OpenCode / Antigravity

Run `spur workflow ...` via the Bash tool; parse `--json` output programmatically. Arguments are passed
directly on the command line.

---

**Template type**: technique
**Purpose**: Operate `spur workflow` across its full lifecycle — choose the execution mode, author, validate, run, and refine dual-mode workflows

> **Shared option declarations (0618):** options shared across command modules resolve from
> `apps/cli/src/commands/shared-options.ts` (`SHARED_OPTIONS`). Never re-declare a shared flag
> inline in a command module — see SKILL.md "Shared option registry" and
> `docs/04_DESIGN.md` §1.0.1.
