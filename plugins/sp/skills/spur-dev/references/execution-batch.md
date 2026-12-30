---
name: execution-batch
description: "The batch driver loop — resolve+freeze a task set, topologically order by dependencies, run each task's pipeline in order by default or fan out a proven-independent subset on request, inspect terminal verdicts, decide continue/halt, and emit a structured batch report. Owns R1–R5 for batch execution; per-task execution reuses task-pipeline.yaml verbatim (ADR-022: orchestration is a loop in the skill, not a new FSM)."
see_also:
  - spur-dev
  - execution-workflow
  - dev-operations
---

# Execution Batch

## Driver state checklist (re-read this after a compaction)

- **Run id** — the batch id in `.spur/run/worktree-<marker-id>.json`, or the persisted Step 5 report
  filename; every later artifact is keyed by it.
- **Markers under `.spur/run/`** — `worktree-<marker-id>.json` (identity + status),
  `worktree-<marker-id>-batch-report.md` (frozen plan + outcomes), `<wbs>-verdict.json` (verdict),
  `<wbs>-question.md` (paused on an operator question).
- **Re-read per state** — this file (Steps 1–5), [execution-batch-report.md](execution-batch-report.md)
  at Step 5, [execution-batch-continuation.md](execution-batch-continuation.md) for `--continue`. Worktree
  isolation and landing for parallel lanes belong to the fleet runtime (WorktreeLaneService,
  FleetIntegrationQueue). For sequential
  `--worktree` the invoking controller owns [Step 7 — Landing](execution-batch-report.md#step-7--landing).
- **Never re-derive the plan** — the frozen plan is the persisted report; a new selector match is
  `not-admitted`, not a plan change.
- **Never stop early** — a batch ends only when no task can run. Context size, elapsed time, token
  spend, remaining estimate and "a clean task boundary" are not reasons to stop, summarize or ask
  whether to continue. Let the platform compact, re-read this checklist and the persisted report,
  then start the next task. `--continue` recovers a session that was killed; it is not a way to
  split work.

> **MCP tools:** before the first `spur` corpus command below, apply the
> [MCP-first rule](cross-cutting.md#mcp-first-tool-preference-b92-task-1394).

## What this file owns

`/sp:dev-run --all` runs a **set** of task files through their pipelines in one operation, in
dependency-correct order. This file owns the batch algorithm: selector resolution, set freeze,
topological ordering, the per-task run loop, optional parallel fan-out, the failure policy, and the
report shape.

Single-task execution is documented in **[execution-workflow.md](execution-workflow.md)** — this file
extends that procedure to the batch case. Read that file first for the single-task pipeline contract;
everything here assumes a task runs through `task-pipeline.yaml` unchanged.

**Foreground batch loop (`runForegroundBatch` / `runForegroundTicks`).** Sequential `dev-run --all`
runs on the shared foreground loop (`packages/app/src/services/fleet-foreground-loop.ts`) with a
run-local writer cap of 1 (`maxWriters: 1`) and `executor: 'host'` (no declared fleet required).
Each round skips pending tasks whose in-batch prerequisite failed or was skipped (naming it, until
nothing changes), dispatches the first ready tasks in the given order up to the writer cap
together, and when no remaining task can become ready (e.g. a dependency cycle) skips the rest
with their unmet prerequisite and ends the batch. Prerequisites outside the batch are ignored;
a cap of 1 with satisfied dependencies keeps the order and outcomes unchanged, and halt, pause,
abort and lost-fence outcomes stay as they were.
HITL surfacing, per-task verdict inspection, and continue/halt decisions stay in the host session
between runs.

```
/sp:dev-run --all ─┬─ interactive sequential omit/inline → host batch loop → inline YAML driver (task N)
                └─ explicit/parallel/headless → sp:super-planner → spur workflow run (task N)
                                                                       └─ agent.run spawns vars.agent
```

The active batch orchestrator owns the spaces **between** task runs: resolve+freeze the set,
topo-sort, run each task's pipeline, inspect terminal state, decide continue/halt, and emit the
report. It does not redefine individual steps. Interactive sequential omit/inline delegates each
ready WBS to the same engine loop as every other path (host executor by default); explicit/parallel/
headless paths delegate to the workflow engine and `vars.agent` resolution.

## Step 1 — Selector resolution (R1)

The batch accepts either `--tasks <value>` or the convenience `--feature <id>`.

**Normalization helper (pseudo-code / comment for implementers):**

```ts
// In command layer or batch resolver (before passing to super-planner)
function normalizeArgs(raw: Args): Args {
  const args = { ...raw };
  if (args.feature && !args.tasks) {
    args.tasks = `feature:${args.feature}`;
    // optional: delete args.feature; or keep for reporting
  }
  if (args.feature && args.tasks) {
    // explicit --tasks wins (per Option A)
    console.warn(`--feature ignored because --tasks was provided`);
  }
  return args;
}
```

**Normalization rules (performed by the command layer before the skill sees $ARGUMENTS, or by the batch resolver):**

- If `--feature <id>[,<id>]` is present and `--tasks` is absent, treat the effective selector as `feature:<id>[,<id>]`. Validate every comma-separated ID and confirm it exists with `spur feature show <id> --json`, deduplicate, and resolve the union once. Apply the same validation to an explicit `--tasks feature:` selector. Abort the entire selection on an unknown ID.
- If both are present, `--tasks` wins (with a one-line note in the batch report).
- **Per-command admission filters (I33 1023).** Step 1 is the shared baseline; commands may layer
  stricter grammar on top — e.g. `/sp:dev-review` rejects `ready`/status pseudo-lists and the mixed
  `--tasks` + `--feature` combination (exit 2), and accepts multi-id `--feature <id>,<id>` as
  caller-level sugar expanded by the command layer before the resolver.

**Feature-derived strict preflight (R2, task 0510).** After normalization, if the **effective
selector** is a feature union (`feature:<id>[,<id>]` through either selector),
run a source-local strict feature check **once per distinct feature** before any task-list resolution, freeze,
dependency resolution, or worktree task execution:

```bash
# monorepo source; installed projects use their resolved `spur` binary
# 1132 R4 (auto-fix-first): repair before checking — machine repairs land first, the
# strict check then judges the repaired file. `--fix` output is collected as
# `autoRepairs` in the batch report.
bun run apps/cli/src/index.ts feature check <id> --fix --json
bun run apps/cli/src/index.ts feature check <id> --strict --json
```

- **Abort shape.** A non-zero check aborts the batch immediately: verdict `aborted`, zero attempted
  tasks, and the structured feature findings (the `--json` finding list) reported verbatim. This is
  the same abort vocabulary as cycle / unknown selector (Step 4/Step 5). **Expected pre-run
  states are classified in code, not here:** the non-aborting set lives in
  `NON_ABORTING_PREFLIGHT_CODES` (`spur task preflight --classify-feature`), consumed through
  `classifyFeaturePreflightFindings`, which splits the finding list into `aborting` and
  `nonAborting` and reports `shouldAbort`. `L4.scenario-unverified` is the expected state of any
  not-yet-run feature (its covering tasks have no PASS verdicts yet) and
  `L4.verifying-incomplete-tasks` is the expected state of a `verifying` feature that gained new
  live tasks (a warning in `FeatureCheckService` until `done`); `--strict` elevates both to error,
  so they are reported verbatim but do **not** abort the batch; every other error finding (L1–L3
  structural, `L4.malformed-verdict-artifact`, `L4.uncovered-feature-scenario`) still aborts. The
  feature-lifecycle done-boundary gate (reached via `spur feature sync <id>`, the forward hop from
  task-pipeline's done close) enforces scenario verification after the batch runs, so pre-run
  unverified scenarios and incomplete tasks are transient, not defects (dogfood 2026-08-11,
  feature I2; 2026-10-08, feature H1). Extend the set by editing that constant, never this prose.
- **Auto-repairs are reported.** Structural repairs applied by `--fix` are listed under
  `autoRepairs` in the batch report, so a green preflight that only passed after a machine repair is
  visible rather than silent. Two producers: the task-level `task check <wbs> --fix` inside the
  task-pipeline precheck guard (its `--json` output is captured at
  `.spur/run/<wbs>-auto-repairs.json`) and the feature-level `feature check <id> --fix` pass above.
- **Exactly once.** The check runs once per selected feature, before `task list`; it is not re-run per task. Any aborting feature stops the entire frozen union.
- **Non-feature exclusion.** Explicit WBS lists, status pseudo-lists, and `ready` selectors add no
  feature check — only an effective `feature:<id>[,<id>]` selector is feature-derived. When `--tasks` overrides `--feature`, use the effective selector to decide whether checks apply.
- **Why.** `FeatureCheckService` emits `L3.scope-delineation` (Scope lacking an In/Out split) as a
  **warning**; feature-scoped batches never ran a strict check before freezing, so the late feature
  transition became the first blocking check. A selector-local strict preflight catches a known
  strict finding before any task pipeline action without changing corpus-wide severity. A not-yet-run
  feature always fails `L4.scenario-unverified` under `--strict`, so that class (and
  `L4.verifying-incomplete-tasks`) is reported-not-aborting per the Abort shape above — the preflight targets defects, not the
  expected pre-run state.
- **Scope.** This preflight is advisory to severity policy: it does not alter `FeatureCheckService`,
  `L3.scope-delineation` severity, `feature sync`, or batch-create.

**Semantic precheck failure under `--auto` (1132 R5).** Per-task precheck runs
`task check <wbs> --fix` before `--precheck` (the task-pipeline precheck guard), so lossless
format defects are repaired in place and never reach the strict verdict. A finding that survives
`--fix` is semantic, and the two profiles diverge:

- **`--auto`:** the task gets **one** `/sp:dev-refine --all --auto` refinement pass (exactly one — never
a loop). If the re-run precheck still fails, the task is marked **skipped** with its findings
recorded in the batch report, and independent tasks keep running. The batch does not abort.
- **without `--auto`:** unchanged halt behavior — the batch stops on the failing task (`--keep-going`
still skips only its in-batch dependents).

**`--auto` implies `--keep-going` (1318 R1).** An unattended batch never stops for a human: under
`--auto` every per-task failure follows §4.2 whether or not the flag is passed — a failed,
cancelled, `stale-evidence` or worker-lost (1317) task is recorded `failed`, its in-batch
dependents are `skipped` with `dependency <wbs> failed`, and independent tasks keep running. The
refine pass above is only the extra step before that, not an exception. Without `--auto` the §4.1
stop-the-batch default is unchanged. No new flag.

`--tasks <value>` (or the effective value after normalization) resolves to a frozen set of task WBS numbers. Resolution happens **once, at
kickoff** — the driver never re-queries `spur task list` to recompute membership mid-batch (R2.1).

| Selector form | Regex / match | Resolution |
| --- | --- | --- |
| Explicit WBS list | `^[0-9, ]+$` | Split on comma; validate each token is a 4-digit WBS; collect the explicit set. (R1.1) |
| `feature:<id>[,<id>]` (via `--tasks` or `--feature`) | literal `feature:` prefix or `--feature` flag | Validate each ID, run `spur task list --feature <id>[,<id>] --json` once, collect and deduplicate WBS across features. Globally topologically order the union; do not run one feature at a time. (R1.3) |
| `ready` | literal `ready` | Resolve the union of `spur task list --status todo --json` + `spur task list --status backlog --json`, drop tasks with open children (R1.5, umbrella-parent exclusion below), then keep only tasks whose every `dependencies[]` entry resolves to `status == done` (via `spur task show <dep> --json | jq '{wbs, status, dependencies, feature_id}'` — R5 metadata-only). Report each excluded task with its unmet dependency. A `deprecated` dependency is *not* satisfied (ADR-137: a frozen task never reads as `done`), so it keeps its dependents out of the ready set. (R1.4) |
| Status pseudo-list | `todo` \| `backlog` \| `wip` \| `blocked` \| `testing` | `spur task list --status <value> --json`; collect `wbs` from each row. (R1.2) `deprecated` is deliberately not a selector value: a frozen task has no pipeline hop to drive, so a batch is never built from that status (ADR-137; `/sp:dev-next` row A10 stops the same way). |
| *(else)* | no match | Error: "unknown selector `<value>`" — list the valid forms and halt before running anything. |

**Dedup:** an explicit list with a repeated WBS (`--tasks 0040,0040`) collapses to a single entry;
the frozen set is a set, not a multiset.

**Umbrella-parent exclusion:** a `ready` candidate whose `spur task list` shows at least one child
task (any non-`done`/non-`cancelled` task with `parent_wbs == <wbs>`) is dropped from the `ready`
set. By decomposition contract a parent "implements nothing itself" — running it would
re-implement a task that is the abstraction over its children. `spur task batch-create` now
auto-transitions decomposed parents to `wip` and refreshes their `## Plan` roster (task 0178
F1/F2), so a `todo` umbrella with open children is a near-impossible-by-construction state;
this rule is belt-and-braces for the rare case where the parent is re-opened or a child was
created outside `batch-create`. Each excluded parent is reported in the batch report with
`reason: "umbrella parent — <n> open children (<child-wbs-list>)"`.

**`ready` edge note:** a `ready` candidate whose dependency is **out-of-set** is resolved here by
status lookup (satisfied → included). In-set dependencies (a task in the set depending on another
task in the set) are NOT pre-validated by the `ready` selector — they are handled by the ordering
algorithm in Step 2, which guarantees the dep runs first. The `ready` selector only filters on
**out-of-set / already-done** deps.

## Step 2 — Freeze + dependency ordering (R2)

### 2.1 Freeze (R2.1)

The resolved set is **frozen** into an ordered plan before the first `spur workflow run`. The driver
iterates this frozen plan; it never shrinks or re-queries membership mid-batch. Even if a task
transitions to `wip` or `testing` as it runs, every originally-selected task is still attempted in
plan order.

### 2.2 Build the dependency graph

Build a directed graph over the **frozen set** using each task's `dependencies[]` frontmatter. An
edge `A → B` means "A depends on B" (B must complete before A runs). Only edges whose target is
**in the set** contribute to the topological sort; out-of-set deps are resolved by status lookup
(Step 2.3).

### 2.3 Out-of-set dependency resolution

For each dependency edge to a task **outside** the frozen set, resolve its current status via
`spur task show <dep-wbs> --json | jq '{wbs, status, dependencies, feature_id}'` (R5 metadata-only):

- status `done` → edge satisfied, drop it from the graph (R2.5). The dependent is unblocked.
- status ≠ `done` → mark the dependent **blocked**. Transitively mark its in-set descendants blocked
  too (fixpoint propagation: any task depending on a blocked task is itself blocked). Exclude all
  blocked tasks from execution and record the unmet dependency + the blocked subtree for the report
  (R2.4). Independent (non-blocked) tasks in the set still run. **`deprecated` is not satisfied**
  (ADR-137): a frozen task never reads as `done`, so the dependent blocks and the report names the
  remedy — re-point the edge, or un-deprecate (`spur task update <dep> todo`).

### 2.4 Topological sort

Do not hand-run the sort — compute it. Write the remaining in-set, non-blocked tasks to a temp file
as a JSON array of `{wbs, dependencies, files?, estimateHours?, priority?}` (`dependencies`,
`estimateHours` from `estimate_hours`, and `priority` from `spur task show <wbs> --json` frontmatter;
`files` = repo paths the task's Design/Plan names; omit when it names none, and the
scheduler then gives that task a wave of its own) and run:

```bash
spur task batch-plan order --tasks <tasks.json> [--concurrency <n>]
# → {"order":[…],"waves":[[…],…],"cycle":null|[…],"overlaps":[…],"mode":"sequential|parallel","reason":"…","hours":{"sequential":n,"parallel":n}|null}
```

`order` is the execution plan; a non-null `cycle` is the abort below. `waves`, `overlaps`, `mode`
and `reason` feed `--schedule auto` (§ 2.4a) and the batch report. The verb implements Kahn's
algorithm (ADR-130 glue over `scheduleBatch` in `packages/app/src/workflow/plan-projection.ts`):

1. Seed the queue with zero-indegree nodes, sorted by **critical path**: the longest estimated
   chain of remaining work first, then priority (P0 first), then WBS (deterministic tie-break).
2. Repeatedly dequeue the first node, emit it, decrement its successors' indegree, and enqueue any
   newly-zero nodes in the same order.
3. If Kahn exhausts the queue with nodes still unsorted, a **cycle** exists.

**Cycle handling (R2.3):** a cycle aborts the **entire batch** before any task runs. Reconstruct a
representative cycle path via DFS over the remaining unsorted nodes and report it (e.g.
`0040 → 0042 → 0040`). Do not run any task in a cyclic batch — running a prefix would partially
execute work whose ordering is undefined. The script reports it as `cycle` (e.g.
`["0040","0042","0040"]`) with an empty `order`.

**File overlap.** Two tasks that declare the same file get a serialization edge oriented by their
dependency order (`overlaps[]` records each), so overlap never creates a cycle and never puts
overlapping tasks in the same wave (`sp:parallel-execution` row 3). A task that declares no files
may touch anything, so it gets an edge to every other task, recorded with empty `files`. It only matters under parallel
execution; sequential order stays a valid topological order either way.

**Finish time.** `hours` compares the estimated total for one worker with `--concurrency` slots; it
is `null` on a cycle or when any task lacks an estimate. Order alone never shortens a sequential
batch: it only puts blocking and important work first. Only parallel lanes, and declared `files`
that let tasks share a wave, bring the finish forward.

### 2.4a `--schedule auto` resolution

`--schedule auto` is decided **once, here, by the active orchestrator** (the host session, or
`sp:super-planner` when an explicit executor is set), after freeze, Step 2.3 blocking and
the § 2.4 schedule, and before any task runs:

| Condition (first match wins) | Resolved mode |
| --- | --- |
| `--worktree` present | `sequential` (parallel rejects `--worktree`) |
| `--agent inline` explicitly passed | `sequential` (inline is the host-session driver) |
| script `mode` is `sequential` (fewer than 2 tasks, `--concurrency 1`, or every wave holds one task) | `sequential` |
| script `mode` is `parallel` | `parallel` |

**Announce the resolution (task 1718 R1).** The active orchestrator prints exactly one line in the
operator conversation before the first task pipeline launches:
`schedule: auto → <sequential|parallel> (<reason>)`. The reason is `--worktree pins one tree` when
`--worktree` is present, `--agent inline is the host-session driver` for explicit `--agent inline`,
and otherwise the script's own `reason`.

**Explicit parallel stays rejected (task 1718 R2).** `--worktree --schedule parallel` is refused
before any task work, naming both `--worktree` and `--schedule parallel`; it is never resolved to
`sequential`.

- **Sequential resolution** continues the Step 3 loop with the frozen `order` (host-inline, or
  subprocess per task under an explicit executor).
- **Parallel resolution** hands off to the explicit/parallel path as
  `runall --tasks <order as comma WBS list> --schedule parallel` plus the operator's other flags. The
  explicit list carries the frozen membership, so the feature preflight (Step 1) is not re-run.
- `--defer-gate` survives either resolution. For sequential mode forward `deferQualityGate=true`, `deferFeatureSync=true`, retain scoped checks per task, and run the full gate on the integrated execution tree before success, wrap, or landing. Reuse eligible current full-gate proof rather than rerunning. After PASS sync each affected feature once; on failure report FAIL and retain recovery evidence.
- The batch report records the same `schedule: auto → <resolved> (<reason>)` line, the widest wave,
  and any `overlaps`.

### 2.5 Result

The ordered execution plan: the critical-path topological list of tasks to run, plus a `blocked` list
(with unmet-dep reasons) and (on cycle) an `aborted` flag with the cycle path.

**Persist it now, not at the end.** Before the first task, write the Step 5 report with every task
`not-attempted`, `**Verdict:** running` and the exact resume command
(`/sp:dev-run --all <original flags> --continue`). Path in the invoking tree:
`.spur/run/worktree-<marker-id>-batch-report.md` under `--worktree`, else
`.spur/run/<RUN_ID>-batch-report.md`. Rewrite it after every task outcome or pause. A provider
failure can kill the host session at any moment, and `--continue` can only rebind what is on disk.

### 2.6 Preflight — TABLE A STOP rows (task 0279 / next-router consumer)

**Before** each `spur workflow run` for a WBS still on the plan, re-check readiness with the pure
helper (preferred) or `sp:next-router` dry-run. Status, dependencies and their statuses are read
from the task corpus; `--status` / `--deps` / `--dep-status` override those reads:

```bash
spur task preflight <wbs> --json
spur task preflight <wbs> --status <status> --deps <comma-deps> --dep-status <wbs:status,...> --json
```

| Result | Batch action |
| -------- | ---------------- |
| `action: run` | Launch `task-pipeline.yaml` for this WBS (happy path **unchanged**) |
| `action: skip` code **A2** | Do not launch; report `preflight-skip` + unmet deps (mirrors TABLE A2) |
| `action: skip` code **A7** | Do not launch; report blocked (handover is operator-side) |
| `action: skip` code **A8**/**A9** | Do not launch; already done / cancelled |
| `action: skip` code **DEPRECATED** | Do not launch; frozen and retained (ADR-137) — the reason line names the un-deprecate command. A deprecated WBS can reach preflight through an explicit `--tasks` list or a `feature:<id>` selector (`spur task list --feature` reports every linked row, whatever its status); the `ready` and status pseudo-lists exclude it |

**Invariants:** Preflight never replaces the pipeline with a loop of `/sp:dev-next`. TABLES A/B/C
remain SSOT in `next-router/references/routing-table.md`. Step 2.3 already pre-blocks many unmet
out-of-set deps; 2.6 is belt-and-braces for status STOP rows and a uniform report shape
(`dev-next:`-style reasons). Parallel mode: preflight each WBS before fan-out.

### 2.6a Operator brief — ask everything once, before the first task

The operator should be able to leave after this step. Sweep the whole frozen set, then ask every
open question in **one** message: the recommended option first, with the effect of each choice.
Ask nothing when the sweep finds nothing. `--auto` does not skip the brief. A headless run has nobody
to ask: take the recommended reversible defaults and park the rest (§ 3.2b).

| Sweep | Ask only when |
| --- | --- |
| `spur task check <wbs> --fix`, then `--precheck`, for every task | a semantic finding needs an operator decision; repair the rest now |
| Blocked tasks (§ 2.3) | dropping them or adding their prerequisite changes the delivered scope |
| Requirements, Design and Q&A of every task | a task needs consent (public surface, dependency, schema, spend, publish, destructive step) or leaves a scope choice open |
| P0/P1 designs, only when `agent.routing` is enabled | the Design is already written: show it and record the answer with `spur task planning-digest <wbs> --json` |
| Git tree and landing target | the base is dirty, or the target is unclear |
| Quota: `spur agent usage --dry-run --json` | an executor in use is near its limit; report a provider that errored as unknown |
| Profile without `--auto` | offer to pre-approve the per-task approve gates, otherwise each one pauses |
| Driver: `--agent` omitted or `inline` with 2 or more tasks | offer `--agent auto`. Inline stages use this session's provider, so its quota limit kills the batch and Spur cannot fail over |
| `hours` (§ 2.4) | parallel saves real time but `--worktree` or `--agent inline` forbids it; name the flags to drop |

Metadata-only reading (§ 3.4) is suspended for this sweep only; a native subagent may read the
bodies and return just the questions. An answer covers exactly the action and tasks it named. Record
the answers in the persisted report so a compacted or resumed driver reuses them and never asks twice.

### 2.7 Visible batch plan (1105 R3)

The batch publishes a generated two-layer plan in the host's native todo list — letters first, digits
per task only at task start. Rows come from `spur task batch-plan` (a thin verb over
`packages/app/src/workflow/plan-projection.ts`), reached like `spur task preflight`. The visible plan is a projection of the frozen
plan, never a second plan: labels carry identity, updates happen at the boundaries below only, and no
per-task letter is ever hand-assigned.

1. **Kickoff (before the first task):** publish `A Prepare batch` (A1 Resolve and freeze task set, A2
   Order by dependencies, A3 Prepare Git, A4 Publish plan) and `Z Batch report`. The task set is
   unknown before A1, so task letters do not exist yet.
2. **After freeze and ordering (Step 2 complete):** write the frozen ordered list to a temp file as a
   JSON array of `{wbs, name}` and render the waves:

   ```bash
   spur task batch-plan waves --tasks <tasks.json>
   ```

   Publish wave 1's rows — one letter (B…Y) per task with no digit children, then `Z Batch report`;
   a batch past 24 tasks publishes the next wave on rollover (same A/Z bookends).
3. **When a task starts:** mark its letter in_progress and add its phase digits, rendered from a
   `spur workflow show task-pipeline.yaml --no-logo --format todo --json` payload:

   ```bash
   spur task batch-plan-children --letter <task-letter> --plan <plan.json>
   ```

4. **When a task ends:** mark the task's letter (and its published digits) with the task's terminal
   outcome — `done` renders completed; `failed`/`skipped`/`blocked` render pending + ` [<outcome>]`
   per the frozen status mapping in
   [cross-cutting.md](cross-cutting.md#shared-startup-contract-task-0814-r1r3r4r6r7r8) § Publish the
   generated plan (per-item and full-list host update styles).

## Step 3 — The driver loop (R3, R4)

```
plan = resolve(--tasks) → freeze → order(deps)        # may abort (cycle) or pre-block (unmet dep)
report = []
persist the report (§ 2.5); operator brief (§ 2.6a)    # the last planned question until the closing one
publish visible plan §2.7: A/Z rows now; one letter per task after this freeze (task batch-plan waves)
RUN_ID = WT-3 marker id under --worktree, else "batch-$(date -u +%Y%m%dT%H%M%SZ)"   # fixed ONCE here; the close-out reuses it
spur workflow commit-guard-start --run "$RUN_ID"       # 1129 R1: fingerprint before the first task writes; the close-out commit stages through it
for wbs in plan:                                       # default sequential mode
    if any dependency of wbs failed earlier in THIS batch:
        report += skipped(wbs, reason); continue       # only relevant under --keep-going
    task check <wbs> --fix; task check <wbs> --precheck   # 1132 R4/R5 — repair first, then judge
    if precheck fails on semantic findings:
        if --auto: one /sp:dev-refine --all --auto pass; still failing → report += skipped(wbs, findings); continue
        else:      HALT (unchanged non-auto behavior; § 2.6a has normally caught this already)
    preflight = spur task preflight <wbs>              # Step 2.6 — TABLE A STOP
    if preflight.action == skip:
        report += preflight-skip(wbs, preflight); continue
    visible plan (§2.7): letter in_progress + batch-plan-children digits at start; letter ← outcome at end
    run: if interactive sequential omit/inline:
             spur workflow run task-pipeline.yaml --vars <vars with executor=host> --json
             perform the returned work item; spur workflow continue <run-id> --answer-text <receipt-path>
         else:
             spur workflow run task-pipeline.yaml --vars <vars> --async --json
             follow trace until terminal    # spur workflow trace "$RUN" --follow --timeout 600000
                                            # (timeout → one checkpoint, exit 1; run continues — never cancel/relaunch)
    if run paused for design approval or quota: apply § 3.2a
    if run paused (escalate HITL ask (0933) or standard-profile approve):
        answered in the brief, or settled by § 3.2b: resume now; otherwise park it (§ 3.2b) and continue
        surface the parked prompt in the closing question (escalate: .spur/run/<wbs>-question.md via workflow.hitl.ask)
        operator answers: spur workflow continue --answer-text <answer> "$RUN" (escalate) | continue "$RUN" (approve)
        resume the SAME run (never relaunch); maxEscalations (default 2) bounds the ask loop
    inspect terminal state + .spur/run/<wbs>-verdict.json
                                           # accept only if trace .run.runId == $RUN AND verdict mtime ≥ .run.startedAt
                                           # (else outcome = stale-evidence, non-done; failure policy applies)
    report += outcome(wbs); rewrite the persisted report
    if terminal == failed OR stuck status:
        recovery = recoveryHint(status, wbs)           # Step 3.3b — at most once
        report += recovery-hint(wbs, recovery)
        # optional: if batch --auto and cardinality==1, dispatch recovery.command once
    if terminal == failed:
        if --keep-going: mark wbs + in-batch dependents as failed/skipped; continue
        else:            HALT; remaining → not-attempted; break    # stop-the-batch default (R3.1)
ask all parked questions together (§ 3.2b), resume those runs, then run dependents they unblocked
emit batch report (per-task outcome + preflight skips + recovery hints + autoRepairs + batch verdict)
```

Parallel mode keeps the same lifecycle but swaps the inner loop for the per-task-worktree fan-out
specified in [§ Parallel isolation](#parallel-isolation---schedule-parallel): take the zero-edge,
non-overlapping frontier from the § 2.4 schedule's waves; **preflight each** selected task; run each ready task's `task-pipeline.yaml`
invocation in its own create-mode worktree; integrate by rebase + `--ff-only` as tasks finish;
recovery stays **sequential** (one WBS). If any decision-framework check fails, serialize and
record the reason.

### 3.1 Per-task execution reuses the pipeline verbatim (R4)

Each task runs through the **standard single-task pipeline** — `task-pipeline.yaml`
— with no new FSM and no step edits. Interactive sequential omit/inline and explicit/parallel
execution both invoke the workflow engine on that file; only the executor differs (host session vs
child process). The batch loop inspects the result and never redefines a
step.

**Explicit/parallel path: launch async, then one bounded follow** (per execution-workflow.md §"Step 2"): a pipeline with
`agent.run` stages runs for many minutes. Always use `--async` + `spur workflow trace`. The watch is a
single bounded call — `--timeout 600000` (10 minutes) is the one bound; a hand-rolled poll loop (and the
retired "10 minutes or 20 polls" rule) is not needed:

```bash
RUN=$(spur workflow run task-pipeline.yaml \
  --vars '{"wbs":"<wbs>","profile":"auto","agent":"claude"}' --async --json | jq -r '.runId')
spur workflow trace "$RUN" --follow --timeout 600000   # single bounded watch to terminal; checkpoint + exit 1 on timeout
spur workflow trace "$RUN" --json | jq '.run | {runId, status, startedAt}'   # inspect: identity, status, freshness anchor
```

A timed-out follow prints one checkpoint naming the run id and last status and exits 1; the run itself
continues — never cancel or relaunch it over a watch timeout. Resume the watch with the same command.

### 3.2 Flag → `--vars` passthrough (R4.2, R4.3)

Only two flags cross the orchestrator→pipeline boundary; both are merged into the per-task
`--vars` JSON:

| Flag | Effect on per-task `--vars` |
| --- | --- |
| `--auto` | sets `"profile":"auto"` (skips the HITL approve gate). Omitting it forwards nothing, so the pipeline uses its default profile (standard — HITL pause surfaces to the operator). (R4.2) |
| `--agent <value>` | omit/`inline` in interactive sequential mode selects the host driver and is not forwarded. `auto` or a name sets **both** `"agent":"<value>"` and `"implementAgent":"<value>"` so every workflow `agent.run` step — including implement — spawns that executor. Headless omit/inline falls through the executor precedence chain. To pin ONLY implement, pass `--vars '{"implementAgent":"..."}'` separately; that explicit var selects the subprocess path. (R4.3, tasks 0483/0503) The opt-in `fleet` value instead maps the run to `"executor":"fleet"`: every `agent.run` stage dispatches through the agent fleet control plane (0942/ADR-126) and neither `agent` nor `implementAgent` is pinned. |

**Inline advisory (task 1718 R3).** For `--all --auto` with `--agent` omitted or `inline`, the
driver prints one advisory line before the first task:
`agent: inline — the host session runs every model stage; use --agent auto for an unattended batch`.
It is advice only — the run continues with the selector the operator gave.

The host session remains the orchestrator for interactive sequential omit/inline. `sp:super-planner`
owns explicit-executor and parallel paths; there the flag pins the per-task step executor, not the
orchestrator.

**Stage routing replaces the pin.** When `agent.routing` is enabled in the effective config
(`.spur/config.yaml` over `~/.config/spur/config.yaml`), pass the literal `"agent":"auto"` and
`"implementAgent":"auto"` to **every** task and pin nothing. An explicit executor outranks the policy, so
a batch pin would make the first task's coder also design and verify every later task. A `failed-agent`
task is still re-dispatched exactly once with `--agent auto`. The report header reads
`Executor pin: none (agent.routing)` and each row lists the executors its stages used. An explicit
`--agent <name>` still pins every stage.
Also set the same `"batchId":"<batch id>"` on every task run, re-dispatches included: `quota.max_climbs`
counts climbs per `batchId`, and without it each run gets its own allowance.

**Executor pin (1318 R2/R3).** With `agent.routing` absent or disabled, `--agent auto` is resolved **once per batch**, not once per task:
after the first task run, read the resolved implement executor from that run's implement `agent.run`
trace event — `spur workflow trace <run> --json` → `.events[] | select(.node=="implement" and
.actionKind=="agent.run") | .result.executor` — and dispatch every later task with
`--agent <that executor>`. The report's header records `Executor pin: <name> (from <wbs>)`; an
explicit `--agent <name>` records `(from --agent)` and needs no resolution. A task whose run ends
with `terminalReason == "failed-agent"` is re-dispatched **exactly once** with `--agent auto`; a
different resolved executor then becomes the pin for the remaining tasks, and a second
`failed-agent` records the task `failed` under the failure policy with the pin kept. No other terminal reason
is ever retried on a new executor. `--agent inline` (host driver) has no executor
to pin, so R2/R3 do not apply.

### 3.2a Design-approval and quota pauses (`agent.routing` only)

Report either pause as `paused` with its reason and the printed `spur workflow continue` command. It is
not a failure: never relaunch the task, switch its executor, or answer a design approval yourself.
Relaying the operator's own answer from the brief is allowed only while the digest it covered is unchanged.

| Pause | Attended | Under `--auto` |
| --- | --- | --- |
| Design approval | Approved in the brief and `spur task planning-digest` is unchanged: resume with that answer. Otherwise park it with its Design and Plan (§ 3.2b) | Same. No code exists yet: leave in-batch dependents `not-attempted` and continue independent tasks |
| Quota wait | Show the reset time; resume the same run after it | The tree may hold unfinished edits: in a shared tree stop starting tasks; with one worktree per task continue independent tasks |

A step that fails with `quota exhausted: …` has no climb left and no near reset. Do not spend the
`failed-agent` re-dispatch on it: report the message and stop starting tasks until the operator decides.

A batch that ends with a paused task is not `clean` and does not land.

### 3.2b Questions during the run — decide or park, never interrupt

1. **Decide** when the choice is reversible, inside the task's scope and needs no consent: take the
   recommended option and record the assumption in the report. Under `--auto` this also answers an
   implement escalation whose question carries such a recommendation; prefix the answer
   `batch default (--auto):` so the transcript never shows it as the operator's.
2. **Park** everything else: scope changes, irreversible actions, consent, design approvals. Mark the
   task `paused`, keep its run, leave its in-batch dependents `not-attempted` and start the next
   independent task.
3. **Shared tree:** continue past a parked task only when `git status` and the diff match the state
   before that task started. Never stash or discard its edits to get there. If edits remain, no
   other task may write in that tree, so ask now.
4. **Close:** when no task can run, ask all parked questions in one message, resume each same run
   with its answer, then run the dependents that became ready. Do this before the wrap and landing.

### 3.3 Terminal-state inspection

Each pipeline run ends in one of two terminal states:

- **`done`** → the task's `## Testing` / `## Review` sections were filled by the pipeline's `record`
  step; the verdict artifact at `.spur/run/<wbs>-verdict.json` confirms `verdict == PASS`. Record
  `done` in the report.
- **`failed`** → the pipeline hit a gate failure (precheck, verify verdict ≠ PASS, or an
  `onEnter` exception). Record `failed` with the blocking reason from the trace. This triggers the
  failure policy.

**Verify-answer table contract (0948 R9).** A verify stage's
`.spur/run/<wbs>-verify-answer.txt` AC table is exactly four columns:
`| AC | Status | Evidence Type | Evidence |`. The evidence-type token
(`test`, `command`, `static-ref`, `manual-review`, `llm-judge`, `n/a`, or a `+`
compound) is isolated in cell 3. A token merged into the evidence cell is not parsed as an
evidence type.

**Driver acceptance (0930 R3).** The trace row and `.spur/run/<wbs>-verdict.json` are accepted as
terminal evidence only if BOTH hold:

1. **Identity** — the accepted run is the dispatched run: the **trace's** `.run.runId` equals
   `$RUN` (compare against `spur workflow trace "$RUN" --json | jq -r '.run.runId'`). The verdict
   artifact itself carries no runId — it is WBS-keyed, so it binds to this run only through the
   trace identity plus the freshness check below.
2. **Freshness** — the verdict file's mtime is at least the trace's `.run.startedAt` (a verdict
   written before this run started is a stale child result, not completion evidence).

Otherwise record outcome **`stale-evidence`** (non-`done`); the failure policy applies. A stale or
mismatched artifact never authorizes cancelling or relaunching the run.

### 3.3b One-shot recovery (task 0279 — next-router consumer)

After a non-PASS terminal state (or when the task status is stuck at `wip`/`testing` without a clean
verdict), consult **one** recovery hop:

```bash
spur task preflight <wbs> --status <status> --recovery
# → e.g. /sp:dev-verify 0042 --auto --next
```

| Rule | Detail |
| ------ | -------- |
| Budget | **≤ 1** recovery consult per WBS per batch — never loop until done |
| Default | Print the exact child command in the batch report |
| `--auto` batch | May dispatch the child **once** when cardinality is 1 and the hop is a single lifecycle command |
| Multi-candidate | Park for the closing question (§ 3.2b) — do not silent-pick (batch `--auto` does not break ties) |
| Forbidden | Replacing the whole batch with repeated `/sp:dev-next` (deep-merge) |

Helper: `recoveryHint(status, wbs)` behind `spur task preflight --recovery`. Tables remain SSOT
in next-router; this only maps status → primary TABLE A hop for recovery.

### 3.3c Feature-sync retry suppression (task 0411; 1004 R3)

During a batch, the per-task `done` state invokes feature status sync. When a feature is
L4-gate-blocked (e.g. not all linked tasks are `done`), the identical blocked proposal repeats on
every call with no intervening input change. The service fixes this, not the engine.

`task-pipeline.yaml`'s `done` state invokes `spur feature sync <feature-id> --json` directly —
retry suppression lives inside the `FeatureService.syncFeature` implementation:

1. On a **blocked** result (`gateBlocked` checked first — a partial hop can have `applied: true`
   while still gate-blocked — then an unapplied from≠to deferral), the service persists
   `.spur/run/feature-sync-blocked-<id>.json` keyed by an input fingerprint (feature file content
   hash, linked task statuses, verdict artifact mtimes).
2. On the next call with an **identical fingerprint**, the service suppresses the redundant sync
   and replays the prior blocked result (`suppressed: true`) without re-deriving hops.
3. On **applied** or **no-op** results, the state file is cleared (no suppression).
4. When the fingerprint **changes** (a task completed, a verdict file updated), suppression is
   invalidated and a fresh sync runs.
5. `--force` (and an explicit confirm re-attempt) bypass the replay and re-derive live; dry-run
   never reads or writes the state.

**Batch driver contract:** the orchestrator does **nothing extra** — the suppression lives inside
the pipeline's `done` state. The driver still
launches `task-pipeline.yaml` verbatim (R4.1); explicit batch gate deferral uses its existing `deferFeatureSync` var. Suppression is transparent: the sync emits the same
`FeatureSyncResult` JSON shape (`suppressed: true` added on replay), so downstream report logic is
unchanged. The only observable difference is fewer redundant `feature sync` derivations.

### 3.4 Metadata-only host controller (R5, task 0510)

The batch **orchestrator** reads status, ordering, and terminal state — never task bodies or trace
output. Task `content`, section bodies (Solution/Testing/Review), and full workflow `output` are
stage/subagent data and must not enter the host context on the green path; the controller that
dispatches native subagents must not defeat that isolation by ingesting the very bodies the
subagents are meant to hold (task 0508's dispatch contract is preserved unchanged).

**Green-path projections — every controller-side read is projected to metadata:**

- `task show --json` reads pipe to `{wbs, status, dependencies, feature_id}` only:

  ```bash
  spur task show <wbs> --json | jq '{wbs, status, dependencies, feature_id}'
  ```

  Use this shape for out-of-set dependency resolution (Step 2.3), the `ready` selector's
  dep-status lookups (Step 1), and any other controller-side `task show`. A status-only lookup may
  narrow further (`| jq '.status'`), but never widen.

- Green-path trace observation projects to `.run | {runId, status, startedAt}` only:

  ```bash
  spur workflow trace "$RUN" --json | jq '.run | {runId, status, startedAt}'
  ```

  The controller decides continue/halt from `.run.status` (ADR-044: judge a run by
  `status === 'done'`, never by string-matching a `finalState` name) plus the accepted verdict
  artifact `.spur/run/<wbs>-verdict.json` under the §3.3 acceptance rule (identity + freshness).
  It never streams or re-reads a full trace merely to summarize status.

**Failure-path reads are bounded.** On a failed/blocked task, request only the terminal error and
the minimal anchor set the batch report needs (e.g. the blocking finding line, the unmet-dep WBS,
the verdict line) — never the entire trace. If a fuller trace is needed for diagnosis, that read
belongs to a subagent or the operator, not to the batch controller's report loop.

## Step 4 — Failure policy (R3)

### 4.1 Stop-the-batch (default unless `--auto`) (R3.1)

By default — i.e. without `--auto` (1318 R1) — the **first** pipeline failure halts the batch.
Remaining tasks in the plan are reported as `not-attempted`. The report lists succeeded, failed,
and not-attempted tasks.

**Run-failed / task-done (observed 2026-10-19, feature D9611).** A run can fail *after* the task is
already finished: the `done` state's close commands run last, and a lint or anchor rule can refuse
the transition on an otherwise green task. Resolve it the honest way — fix the finding through the
owning surface, re-run the same close command, and confirm the task reads `done` with a PASS verdict
— then record the task as `done (run-failed-recovered)` with the failing command in the report.
That is **not** a `failed` outcome: the failure policy applies to a task that did not reach its
contract, not to a run whose last recorded state was superseded. Surface it in the report either
way (never silently continue), and never re-run the pipeline just to flip a run row from `failed` to
`done` — a second run re-executes model stages for a task that is already closed.

### 4.2 `--keep-going` (R3.2), or implied by `--auto`

With `--keep-going` — passed explicitly, or implied by `--auto` (1318 R1) — a failed task does
**not** halt the batch. Instead:

- The failed task's **in-batch dependents** (tasks in the plan that transitively depend on it) are
  marked `skipped` with the failed dependency as the reason — they cannot run because their dep did
  not reach `done`.
- **Independent** tasks (no dependency path to the failed task) still run.

This requires the driver to track, per failed task, which later plan entries depend on it —
derivable from the same dependency graph built in Step 2.

## Step 5 — Batch report (R5.2)

Read [execution-batch-report.md](execution-batch-report.md) at Step 5 — the structured Batch Report
template, the worktree evidence-persistence rules and Step 6 Batch wrap (`--wrap` / `--next`).

## Worktree isolation (`--worktree [<name>]`)

For sequential `dev-run`, after readiness and before writes, bind the invoking checkout,
its checked-out base branch and HEAD. Require a clean base including untracked files. On a dirty
base apply the [operator choices](execution-batch-report.md#step-7--landing) before starting.
For bare `--worktree` create a fresh sibling from that SHA on a unique run branch. For named
reuse apply the [ownership rules](flag-glossary.md#flag-worktree). Verify the registered path,
branch and actual working directory before the first write. Stop if isolation fails.

Persist both paths, branch names, starting SHA, create/reuse ownership and requested delivery
(local or PR) in the invoking WT-3 marker with `landing=pending`. Keep this obligation on the
host plan across every handoff. Step 5 is provisional. After Step 6 (even when skipped) return
to **Step 7 — Landing** before reporting success or advancing `--next` outside this batch.
The task pipeline runs in the isolated checkout. Its terminal status alone cannot prove integration.

## Gate preflight

The cheap rule gates fail fast when run first — the full-gate run is dominated by the ~65 s test
suite, so a gate run that dies at `test-post-check` or `corpus-check` wastes most of its wall time.
Before launching a full `spur-check:full`:

1. **Run the static checks first** — `spur self exec lint` (biome over the whole tree plus every workspace
   typecheck). They fail in ~20 s and are the two defects that most often kill a full launch: a
   formatting miss in a touched test file, or a generated declaration surface that no longer lists a
   new export. Measured 2026-10-12: two consecutive `spur-check` launches died here and each spent
   its whole wall time before reaching the suite.
2. **Then the static rule gate** — `spur self exec rules-pre` (`no-console-output`,
   `no-direct-process-spawn`, `cli-*`, `require-corresponding-test`, `every-export-has-tsdoc`).
   It catches boundary and TSDoc violations before tests. Run `spur self exec rules-post`
   (`coverage-cert`, `coverage-gate`) after the canonical test suite.
   Two `coverage-gate` facts change how you call post-check: it **fails closed when
   `.coverage/lcov.info` is absent**, which is the normal state of a fresh worktree, so run it after
   the suite has written coverage or expect that one error instead of reading it as a finding; and a
   targeted `bun test <file>` **overwrites** the tracefile, so post-check judges partial data if it
   runs after one (the `coverage-gate` rule's own header documents both facts).
3. **Promoted code must satisfy the boundary rules `scripts/` never enforced.** A command module
   moving from `scripts/` into `apps/cli/src` must route output through the `CommandOutput` seam (no
   `console.*`), spawn processes via `NodeProcessExecutor` (no `Bun.spawnSync`), get a
   `runtime-boundaries` fs-io exemption for sync reads (mirrors `commands/task/shared.ts`), and a non-command helper
   must not live in `apps/cli/src/commands/` (the noun scan treats every file there as a noun).
4. **Doc/TSDoc edits shift `file:line` anchors** cited by other tasks — nothing
   detects the drift mechanically. Repoint the shifted citations (via `spur task update --section`)

## AC traceability

| AC | Where satisfied |
| --- | --- |
| R1.1–R1.4 (selector grammar) | Step 1 — selector resolution table |
| R1.5 (umbrella-parent exclusion) | Step 1 — "Umbrella-parent exclusion" paragraph |
| R2.1 (freeze at kickoff) | Step 2.1 |
| R2.2 (topological order) | Step 2.4 (Kahn, critical-path tie-break) |
| R2.3 (cycle aborts) | Step 2.4 cycle handling |
| R2.4 (unmet out-of-set dep blocks subtree) | Step 2.3 + Step 4.2 |
| R2.5 (satisfied out-of-set dep allowed) | Step 2.3 |
| R3.1 (stop-the-batch default) | Step 4.1 |
| R3.2 (`--keep-going` skips subtree) | Step 4.2 |
| R4.1 (each task reuses the pipeline verbatim) | Step 3.1 |
| R4.2 (`--auto` → profile=auto) | Step 3.2 |
| R4.3 (`--agent` merged into per-task vars) | Step 3.2 |
| R5.1 (orchestrator boundary) | "Zero engine code" preamble + Step 3 |
| R5.2 (structured batch report) | Step 5 |
| 0411 (bounded feature-sync retry suppression) | Step 3.3c — wrapper lives in pipeline `record`; driver unchanged |
| 0510 R2 (feature-derived strict preflight) | Step 1 — "Feature-derived strict preflight (R2, task 0510)" |
| 0510 R5 (metadata-only host controller) | Step 3.4 + projected `task show` / trace snippets in Step 1, 2.3, 3.1 |

## Parallel isolation (`--schedule parallel`)

See [§ `--schedule parallel` — engine-owned](#-schedule-parallel--engine-owned-g76-134113421343).

<a id="-schedule-parallel--engine-owned-g76-134113421343"></a>

## `--schedule parallel` — engine-owned (G76 1341/1342/1343)

Parallel mode is engine-owned (`packages/app/src/services/worktree-lane-service.ts`,
`packages/app/src/services/fleet-integration-queue.ts`, `packages/app/src/services/fleet-foreground-loop.ts`):
The frozen set is tagged `fleet:auto`, the fleet tick opens one **lane** per write dispatch, and the
integration queue rebases, gates and fast-forwards each finished lane. Reports are projected from
`fleet.lane.*` / `fleet.task.integrated` events via `fleetReportRows`. A batch without an enabled fleet, a
coder member or `agent.fleet.maxWriters` refuses parallel mode with the fix named rather than
falling back to serial (`parallelRefusal`). Surviving contracts: a dependent starts only when its in-set
dependencies are **integrated**, not merely pipeline-terminal (admission reads `fleet.task.integrated`,
never corpus status); `--worktree` is rejected under `--schedule parallel`; `--defer-gate` runs the
one full gate on the integrated base ref; a rebase conflict aborts, retains lane and branch, and
records `integration-conflict` (never auto-resolved). Nothing in this file runs manual isolation or
landing commands.

## Subagent execution disciplines

Parallel fan-out and any subagent dispatch obey the four disciplines owned by
[sp:parallel-execution](../../parallel-execution/SKILL.md) (its "Subagent execution disciplines" section is the SSOT):

- **File-handoffs** — pass the artifact as a file path, never bulk context in the dispatch prompt.
- **Durable progress ledger** — per-task status + result location recorded in a file/the batch report so a resumed or compacted run knows what already ran.
- **Per-role model selection** — the cheapest model that fits each role (`--agent` pins the executor; an enabled `agent.routing` picks the tier per workflow stage; otherwise the discipline picks the model per role).
- **Never pre-judge the reviewer** — verify/review subagents receive artifact + contract only; no pre-rated severity, no "do not flag X".

## Batch continuation (`--continue`) — identity binding + checkpoint reconciliation (task 0919)

Read [execution-batch-continuation.md](execution-batch-continuation.md) with `--continue` — original
identity re-binding, checkpoints-as-hints reconciliation and the resumed-run terminal rules.
