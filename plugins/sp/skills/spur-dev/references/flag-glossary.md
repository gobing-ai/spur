---
name: flag-glossary
description: "Extracted sections (task 0408): the shared-flag glossary — one canonical entry per flag shared by two or more /sp:dev-* commands — and the --next chain contract that expands the --next entry. Moved verbatim from dev-operations.md; the operation catalog stays there."
see_also:
  - spur-dev
  - dev-operations
---

# Flag Glossary

The shared-flag glossary and the `--next` chain contract, extracted from `dev-operations.md` (task
0408). Every flag shared by two or more `/sp:dev-*` commands has exactly one canonical entry here;
the chain contract is the prose expansion of the `--next` entry. The operation catalog (map, backing
patterns, skill-backed, inline) remains in `dev-operations.md`.

## Flag glossary

Every flag shared by two or more commands has exactly one entry here. This is the single place a
shared flag's meaning is stated; command argument-hints and table rows cite it and must not
re-define it. The shared-flag set is derived mechanically from all live `dev-*` command argument-hints (a flag
counts as shared when it appears in two or more); flags appearing on a single command stay documented
in that command's body and are not listed here.

**Reference form (mechanically detectable).** Each `dev-*` command carries exactly one canonical
footer link to `../skills/spur-dev/references/flag-glossary.md`, enforced by
`scripts/commands/validate-commands.ts` (task 0412). Per-flag deep links are not required.
`command-flag-parity.test.ts` derives shared flags from all live hints and requires exactly one
canonical glossary entry per shared flag. Each entry retains its `#flag-<name>` anchor, where
`<name>` is the flag minus its leading `--` (so `--keep-going` → `#flag-keep-going`), for navigation.

**Availability rule.** Two flags are only declared where the underlying capability already exists:
`--json` where the command already produces a structured result a script could consume; `--auto`
where the command already has at least one HITL gate. The rule forces a declaration only where the
capability exists — a command that would benefit from `--json` but produces only prose is recorded
as a follow-up, not quietly left inconsistent.

### `--file <path>` — specify the operation's input or output file

<a id="flag-file"></a>

**Anchor:** `#flag-file`.

Resolve relative paths against the invocation directory before switching to an execution
repository/worktree; preserve quoted paths with spaces. The command defines format and direction:
job-dump writes/refreshes Markdown, job-resume reads Markdown, job-continue optionally reads a handoff,
and feature-change reads its mapping file. Required for job-dump and job-resume; neither has a
default path.

For job handoffs, `<file>.json` is the optional typed twin, including the `.md` suffix when present
(`job.md.json`). Job-continue accepts `--handoff <path>` to select a different twin. Validate it
using the [job-dump contract](dev-operations.md#11a-job-dump); it supplements the Markdown context
and is unavailable when the required real feature/task identity is missing.

### `--agent <inline|auto|name>` — name who does the model-bearing work

<a id="flag-agent"></a>

**Anchor:** `#flag-agent`.

**SSOT:** the full contract — the one rule, value semantics, executor precedence chain,
`implementAgent` override, objective triggers, and surface-derivation logic — lives in
[cross-cutting.md](cross-cutting.md#inline-default-execution-surface).
The value table below is the C3a cross-file parity surface (kept in lockstep with the SSOT by
`scripts/commands/validate-flag-contracts.ts`), not an independent restatement.

| Value                           | Who does the work                                                           | Derived surface                                                             |
| ------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `(omitted)`                     | The agent running this session                                              | Host session — host-controlled; eligible model stages may use a native subagent (0508). Identical to explicit `inline` (0687 R1: inline is the default selector) |
| `inline`                        | The agent running this session                                              | Host session — eligible model stages may use a native subagent (0508, generalized to explicit inline by 0687 R2); on a headless dispatch surface AgentService substitutes tier resolution with a warning (0687 R3), never a rejection |
| `auto`                          | The role the caller declared — this command's `role:` frontmatter or the workflow step's `role:` (Layer 1, `plugins/sp/references/roles.md`); with nothing declared, `agent.default`'s role (0542) | Subprocess                                                                  |
| `<name>`                        | That coding agent or configured executor                                    | Inline when it is the current session's agent; subprocess otherwise         |

**Declared-role threading (0538 R1).** Every command file declares `role: <scribe|coder|reviewer|planner>`
in its YAML frontmatter, taken from its row in `plugins/sp/references/roles.md`; the dispatcher
threads it into `--agent` so subprocess dispatch routes by the declared role. An explicit `--agent`
value always wins; the declared role is the default when the flag is `auto`/omitted at a subprocess
boundary. The same declaration exists on workflow `agent.run` steps (`role:` beside `agent:`) and is
threaded by `AgentRunActionRunner`; a pin still beats role routing permanently (0536 R2).

The previous `--inline` and `--subprocess` flags (feature H82, task 0413) are collapsed into this
selector: `--inline` → `--agent inline`, `--subprocess` → `--agent auto`. Those two flags are no
longer part of the command surface; their anchors (`#flag-inline`, `#flag-subprocess`) are retained
as stubs below so external links do not dangle. **Restored equivalence (0687 R1/R2):** the
`--inline` → `--agent inline` leg of the collapse means "equivalent to omitting the flag" again —
inline is the default selector and omitted/explicit `inline` resolve identically on every surface
(see [cross-cutting.md](cross-cutting.md#inline-default-execution-surface)). Operator-layer vocabulary (task 0405): `agent` names
the concrete coding-agent tool; `executor` remains the domain-layer role and is not a command flag.
`inline` and `auto` are reserved values — config validation rejects an executor claiming either.

**Fleet executor (0942, ADR-126, opt-in).** On the pipeline selectors (`dev-run`, `dev-run --all`),
`--agent fleet` maps the workflow run to the executor var `executor: 'fleet'`: every `agent.run`
stage dispatches through the agent fleet control plane instead of spawning a subprocess, with a
subprocess fallback only when the run declares `executorFallback: 'traditional'`; otherwise an
unavailable fleet fails the stage loudly (0937 `failed-agent`). `fleet` is deliberately not part of
the `<inline|auto|name>` selector grammar above — the value table and the executor precedence chain
are unchanged. Contract: fleet-config-declaration.md (Spur source: docs/design/fleet-config-declaration.md).

#### `--inline` (removed — collapsed into `--agent`)

<a id="flag-inline"></a>

**Anchor:** `#flag-inline` (stub retained to avoid dangling external links).

Removed in feature H82 (task 0413). `--inline` is now `--agent inline`. See
[`--agent`](#flag-agent) above and
[cross-cutting.md](cross-cutting.md#inline-default-execution-surface) for the full contract.

#### `--subprocess` (removed — collapsed into `--agent`)

<a id="flag-subprocess"></a>

**Anchor:** `#flag-subprocess` (stub retained to avoid dangling external links).

Removed in feature H82 (task 0413). `--subprocess` is now `--agent auto`. See
[`--agent`](#flag-agent) above and
[cross-cutting.md](cross-cutting.md#inline-default-execution-surface) for the full contract.

### `--next` — chain-to-completion with propagation

<a id="flag-next"></a>

**Anchor:** `#flag-next`.

On success, hand the task back to `sp:next-router`, which resolves the next dispatch and re-invokes
with `--next` still set, until the work is done or a gate stops it. The flag is a **chain
to completion**, not a single step, a mode selector, or a status transition. `/sp:dev-next` (the
command) runs the next step **once**; `--next` (the flag) makes any command it is passed to **keep
going**. Neither is renamed. For dev-verify with `--fix all`, this includes guarded feature
advancement after final strict shippability PASS (once per batch); `--skip-shippable` opts out.
The explicit `--force --focus all --fix all --next` combination additionally completes selected
implement-ready tasks through normal run admission before verifying.

**Redefinition (breaking).** Before this entry (feature H8, task 0399, 2026-07-31) `--next` carried
four incompatible meanings across seven commands: chain-ish (`dev-verify`, `dev-verify --all`), a
mode selector (`dev-run` → implement-only), a deprecated no-op (`dev-review`), and undeclared
declarations never explained (`dev-refine`, `dev-refine --all`, `dev-brainstorm`). Task 0401 reconciled
all seven against this single definition. Existing `dev-run --next` invocations selecting
implement-only mode are the only genuinely breaking case; the replacement is `--mode implement`.

### `--json` — emit machine-readable output

<a id="flag-json"></a>

**Anchor:** `#flag-json`.

Emit the command's result as structured JSON a script can consume, instead of the human-readable
default. Only declared where the command already produces a structured result; declaring it never
implies building a new output shape.

### `--auto` — skip objective HITL confirmations

<a id="flag-auto"></a>

**Anchor:** `#flag-auto`.

Skip objective HITL confirmations inside this command (feature-check, batch-create, the approve
gate). Taste gates and irreversible HITL gates (e.g. `--merge`) still pause even under `--auto`.
Only declared where the command already has at least one HITL gate the flag can skip.

**Planning exception** (`dev-idea`, `dev-plan`): `--auto` also accepts the recommendation at the
taste gates (idea-eval, design-approval) — every gate there is reversible corpus writes. A gate
without an actionable recommendation (missing eval recommendation, FAIL design check) still pauses.

**Batch policy** (`dev-run --all`): `--auto` implies `--keep-going` — an unattended batch never stops
for a human. With `--agent auto` the driver also pins ONE executor for the batch — `Executor pin:
<name>`, read from the first run's implement `result.executor` — and only a `failed-agent` ending
re-resolves it, exactly once (1318 R1–R3).

### `--keep-going` — batch failure policy: skip dependents, continue independents

<a id="flag-keep-going"></a>

**Anchor:** `#flag-keep-going`.

Batch operation only (`dev-refine --all`, `dev-run --all`). When a task in the batch
fails, skip its in-batch dependents and continue the independent ones, instead of the default
halt-on-first-failure. Never silently retried; the failure is still reported.

**Default:** off, except under `--auto` — `--auto` implies `--keep-going` (1318 R1), because an
unattended batch that stops to wait for a human is the defect it was supposed to avoid. To stop at
the first failure, run without `--auto`.

### `--defer-gate` — opt-in integrated batch gate policy (task 1111 / H15)

**Applies to:** `/sp-dev-run --all` with sequential, parallel, or auto schedule.
**Default:** off for explicit batch ownership; the task pipeline retains its configured incremental/full policy.

With `--defer-gate`, each task's `gate` state (every visit) runs the **light tier** (changed-scope
format, per-workspace typecheck, related tests) and writes `DEFERRED` — never `PASS` — to
`.spur/run/<wbs>-test-gate.status`. The orchestrator then owes **one integrated full gate** on the
base ref over the merged slices, **before** the deferred feature sync; on FAIL the batch verdict is
FAIL, the feature sync is skipped, and the report lists a per-branch re-gate command for each
branch newest-first (no automatic bisect). Report rows of deferred tasks carry `gate: deferred`.

Two properties are load-bearing and are asserted structurally:

- **Early feedback survives.** The light tier still runs per task, so an obviously broken slice
  fails inside its own worktree instead of at the end of the batch (the reason ADR-124 rejected an
  unconditional single end-of-run gate).
- **The full tier is still the only `PASS` writer.** Only the integrated run can claim a green
  project gate; the per-task token is `DEFERRED`, and the deferred `gate → review`
  guard accepts it only while `deferQualityGate = "true"` (the pipeline default since the
  incremental gate; pass `"false"` for a full gate on every task).

Sequential batches use the same scoped per-task feedback with `deferQualityGate=true` and `deferFeatureSync=true`. The controller runs the full gate on the final integrated execution tree before successful landing or feature sync; a failed gate retains the tree and records failure. The flag is rejected for a single-task invocation. ADR-124 carries the dated clarification.

<a id="flag-defer-gate"></a>

**Anchor:** `#flag-defer-gate`.

### `--concurrency <n>` — parallel batch worker bound

<a id="flag-concurrency"></a>

**Anchor:** `#flag-concurrency`.

`dev-run --all` under `--schedule parallel` (task 0931), or `--schedule auto` resolved to parallel: at most `<n>` task pipelines run at once
(default 2, `n ≥ 1`). A dependent task starts only after every in-set dependency has been
**integrated** onto the base ref — see
[execution-batch.md § Parallel isolation](execution-batch.md#parallel-isolation---schedule-parallel).
Ignored in sequential mode; `--concurrency 1` pins `--schedule auto` to sequential. Each worker is one more concurrent quality gate; raise it only when
the host has the CPU for it.

### `--continue` — resume an interrupted batch from checkpoint

<a id="flag-continue"></a>

**Anchor:** `#flag-continue`.

Resume a batch (`dev-run --all`) or task (`dev-run`) that was interrupted mid-run, picking up from the
recorded checkpoint rather than restarting. Orthogonal to `--next` (lifecycle chaining) and
`--keep-going` (failure policy): the three axes address different problems and `routing-table.md`
offers `--continue` and `--next` as competing options only when the batch was interrupted mid-run.

### `--wrap` — run the wrap hop after the main step

<a id="flag-wrap"></a>

**Anchor:** `#flag-wrap`.

After the main step completes, run the wrap hop (learnings, metrics, doc-sync). On `dev-run --all`
with `--next`, wrap runs **once for the batch** after every task reaches terminal status, mirroring
the batch-once shippable gate `dev-verify --all` uses. Without `--next`, `--wrap` is wrap-without-
chaining — the single task or batch wraps without advancing the lifecycle. On `dev-find --lens way` it
wraps the one resolved ticket inside the worktree before the merge, and is skipped in chart mode.
Mutually exclusive with `--wrap-pr`.

### `--wrap-pr` — run wrap hop, push branch, and create a Pull Request

<a id="flag-wrap-pr"></a>

**Anchor:** `#flag-wrap-pr`.

After the main step completes, run the wrap hop (learnings, metrics, doc-sync) and close-out commit,
then push the worktree or dedicated task branch to `origin` and open a Pull Request targeting the base ref using
`gh pr create`. Mutually exclusive with `--wrap` (specifying both exits 2). Full mode only; requires
`--worktree` or execution on a dedicated non-base branch (refuses execution directly on `main`).
On `dev-run --all`, PR creation runs **once for the batch** over the `done` subset. When used with
`--worktree`, leaves the local base branch unmodified and records the PR URL in the worktree marker.

### `--force` — bypass a named guard

<a id="flag-force"></a>

**Anchor:** `#flag-force`.

Bypass a specific named guard that would otherwise stop the command (e.g. the terminal-task re-audit guard on
`dev-verify` or the per-HEAD review dedupe on `dev-pr-review`). Named, not global:
the command documentation states which guard is forced. Never bypasses lifecycle status transitions
or irreversible HITL gates.

### `--feature <id>` — scope the operation to a feature

<a id="flag-feature"></a>

**Anchor:** `#flag-feature`.

Scope the operation to tasks under a feature id (`^[A-Z][1-9]*$`). `dev-refine --feature <id>` implies batch mode. On `dev-run --all`, `dev-verify --all`, `dev-wrap --all`, `dev-review`, `dev-find --lens conflict`, and `dev-gtd` it takes a comma list (`--feature <id>[,<id>]`) — the union of the feature task sets, resolved once and frozen. Explicit multi-feature verification certifies each selected feature independently after all task legs. With `--next`, advance only after the batch and all selected strict checks PASS.

### `--check <cmd>` — validation command for iterate-and-check loops

<a id="flag-check"></a>

**Anchor:** `#flag-check`.

Verification command a command iterates against (`dev-simplify`, `dev-refactor`, `dev-gitmsg`). The command
establishes a baseline with it before the first change and re-runs it after each change. On the
refactor workflow, one trusted baseline runs even for report-only and one independent trusted check
runs per applied finding; a finding's descriptive `verify` text is never executed. When `--check` is
omitted, the refactor wrapper passes the bound configured project-gate literal as `checkCommand`;
an unbound gate stops at resolve with `trusted-check-missing` (never a guessed command).
`dev-gitmsg` uses it as a one-shot opt-in pre-commit gate: run once, non-zero commits nothing, no
fix loop. A command without `--check` in its contract runs no gate.

### `--focus <dims>` — constrain the operation to specific dimensions

<a id="flag-focus"></a>

**Anchor:** `#flag-focus`.

Constrain the operation to a named subset of dimensions — review dimensions on `dev-review`
(vocabulary SSOT: [code-verification/SKILL.md](../../code-verification/SKILL.md) review mode —
`dev-verify`/`dev-verify --all` keep their SECUA-only lens set), a refactor lens set on
`dev-refactor` (`api|architect|tests|ui|auto`), a refine focus mode on
`dev-refine`/`dev-refine --all` (`all|requirements|background|constraints|acceptance|quick` —
[dev-operations.md](dev-operations.md) § refine), or a reconstruction lens on `dev-reverse`
(`all|stack|dependencies|data|flows|api|security|quality|performance`).
Narrowing reduces token cost; omitting runs
all dimensions.

### `--scope <path>` — limit the operation to a path

<a id="flag-scope"></a>

**Anchor:** `#flag-scope`.

Limit the operation to a file or directory path (`dev-arch`, `dev-debug`, `dev-find`, `dev-fixall`, `dev-gitmsg`, `dev-refactor`, `dev-review`, `dev-simplify`) to
bound the working set. On `dev-review` and `dev-find --lens conflict` it takes a comma list of paths —
normalized, nested and duplicate paths merged; `dev-review` runs one advisory sub-review per
surviving path seeds one audit with all of them.

### `--all` — widen the operation to everything in its domain

<a id="flag-all"></a>

**Anchor:** `#flag-all`.

Two senses, one rule: drop the default narrowing and operate on the full set. Declared by
`dev-gitmsg`, `dev-gtd`, `dev-refresh`, `dev-run`, `dev-refine`, `dev-verify` and `dev-wrap`.

- **Batch scope** (`dev-run`, `dev-refine`, `dev-verify`, `dev-wrap`, task 1390): run the operation
  over a task *set* instead of one `<wbs>` — the former `dev-run --all` / `dev-refine --all` /
  `dev-verify --all` / `dev-wrap --all` commands. `--all` is an explicit switch, mutually exclusive with
  `<wbs>`, so a mistyped WBS can never silently become a batch. The batch selectors
  (`--tasks`, `--feature`, `--status`, `--since`) narrow it; with none, the operation keeps its
  former default set.
- **Domain widening** (`dev-gitmsg`, `dev-gtd`, `dev-refresh`): on `dev-gitmsg` the default set is the git
  index and `--all` widens it to every change in the tree — unstaged **and untracked**; on
  `dev-gtd` the default set is kicked-off unfinished work and `--all` widens it to every non-terminal
  pending feature and task; on `dev-refresh` the default is one feature or task and `--all` sweeps
  every feature. An explicit `--scope <path>` (or `--feature`/`--tasks`/`--status` on `dev-gtd`)
  still bounds the result and always wins over auto-discovery.

### `--lens <conflict|issue|next|way>` — select the dev-find lens

<a id="flag-lens"></a>

**Anchor:** `#flag-lens`.

Pick which lens `dev-find` routes to: `conflict` (`sp:conflict-finding`), `issue`
(`sp:history-anatomy`), `next` (`sp:next-feature`) or `way` (`sp:wayfinder`, worktree-isolated).
Omitted → `next`. The command strips the flag and forwards every other argument verbatim to the lens
skill; an unknown value prints the lens table and stops (task 1477).

### `--pillar <source|tasks|features|authority|all>` — audit pillar selection

<a id="flag-pillar"></a>

**Anchor:** `#flag-pillar`.

On the conflict lens (`dev-find --lens conflict`, formerly `dev-find-conflict`): which pillar pair the
authority-aware audit compares. `all` (the default) walks every pair; naming one pillar bounds the
audit to conflicts that touch it, which is how a focused re-audit stays cheap after a scoped fix.

### `--recompute` — ignore the cache branch and recompute

<a id="flag-recompute"></a>

**Anchor:** `#flag-recompute`.

On the issue lens (`dev-find --lens issue`, formerly `dev-find-issue`): bypass the history-anatomy cache
branch and recompute the report from the imported history. Use it after a re-import or when the
cached branch no longer matches the data; the default reuses the cache.

### `--resolve` — open the confirmation workflow for repairs

<a id="flag-resolve"></a>

**Anchor:** `#flag-resolve`.

On the conflict lens (`dev-find --lens conflict`, formerly `dev-find-conflict`): a confirmed finding may be
routed to its owner surface through the confirmation workflow. Without the flag the lens is
read-only — it reports and never mutates.

### `--dry-run` — print the plan without executing

<a id="flag-dry-run"></a>

**Anchor:** `#flag-dry-run`.

Resolve and print what the command would do, without dispatching or mutating state. The plan output
is the contract; divergence between `--dry-run` and the real run is a bug.

### `--tasks <selector>` — explicit task selector for a batch

<a id="flag-tasks"></a>

**Anchor:** `#flag-tasks`.

Batch operation (`dev-find`, `dev-gtd`, `dev-refine`, `dev-review`, `dev-run`, `dev-verify`, `dev-wrap`). An
explicit selector — WBS list, status pseudo-list (`todo`, `wip`), `feature:<id>[,<id>]`, or `ready` —
resolving to the set the batch runs over. On `dev-review` and `dev-find --lens conflict` the selector is restricted to the
review-safe forms: comma WBS list and `feature:<id>` — status pseudo-lists and `ready` are
rejected (they select work to do, not work to review). Wrap accepts comma WBS and feature unions. On `dev-run --all` and `dev-verify --all` supply `--tasks` or `--feature`; `--tasks` takes precedence. On batch `dev-refine`, supply `--feature` or `--tasks`. `--tasks` takes precedence if both are supplied and requires `--all` when used without `--feature`.

### `--mode <kind>` — select an execution mode

<a id="flag-mode"></a>

**Anchor:** `#flag-mode`.

Select an execution mode: `full|implement` on `dev-run` (full pipeline vs implement-only),
`sequential|parallel|auto` on `dev-run --all` (serial, fanned-out independent subset, or chosen from the
frozen batch's dependency waves — see [execution-batch.md § 2.4](execution-batch.md#24-topological-sort)),
the reconstruction depth
`briefing|structure|architecture|design|full` on `dev-reverse`, and `daily|ad-hoc` on
`dev-find --lens issue` (the history-anatomy report mode). Mode selection is explicit and orthogonal
to `--next`.

### `--date <YYYY-MM-DD>` — local calendar day selection

<a id="flag-date"></a>

**Anchor:** `#flag-date`.

Select a local calendar day on `dev-find --lens issue` (daily mode) and `dev-daily` (report date). DST-aware:
`--date <that-date>` spans the full local calendar day including any daylight-saving shift, never a
fixed 24-hour offset.

### `--task <wbs>` — task work or task narrowing

<a id="flag-task"></a>

**Anchor:** `#flag-task`.

Connect the current command's result to task work, or narrow a history analysis to one task
(`dev-brainstorm`, `dev-debug`, `dev-dogfood`, `dev-find`). The value and
the effect are per-command — this flag is a family, not one behavior:

- `dev-brainstorm` `[<feature-id>]` — **creates** one task from the chosen approach, landing at
  `todo` ready for refine. Optional feature id scopes it.
- `dev-find --lens next` `[<feature-id>]` — after confirm, dispatches the planning half on the ranked
  winner (`/sp:dev-plan` to decompose, then `/sp:dev-refine --all --depth ready` to freeze
  implement-ready). Creates no task itself. Interactive by default; with `--auto`, auto-accepts the
  offered target (rank-1 or the explicit id) and forwards `--auto` to the children. Optional feature
  id names the target instead of offering rank 1.
- `dev-debug` `[<wbs>]` — **attaches** findings to an existing task. Optional WBS names it.
- `dev-dogfood` (no value) — **creates** a new review-template task for the run's findings
  (`spur task create --template review`); it does not attach to or update the task under test.
  The workflow-owned sink creates at most one review task per run (receipt reuse, never a second
  duplicate on resume or ambiguous create).

### `--since <ref>` — lower bound on a range

<a id="flag-since"></a>

**Anchor:** `#flag-since`.

Lower bound on a range: a git ref on `dev-changelog`, or an ISO date on `dev-find --lens issue` and
`dev-wrap --all` (filters done
tasks by `updated_at >= date`).

### `--fix <policy>` — remediation policy

<a id="flag-fix"></a>

**Anchor:** `#flag-fix`.

Remediation policy on verify-family commands (`dev-verify`), the refactor
coordinator (`dev-refactor`) and the session review (`dev-review-session`):
`none|blockers-first|all`. `none` reports findings without fixing; `blockers-first` fixes only P1/P2;
`all` fixes actionable findings and required gate failures in the authorized scope before the final
verdict. On the refactor workflow: a green `none` run writes both artifacts and applies nothing (one
trusted baseline check still runs; a red baseline writes the report only); `blockers-first` applies
P1/P2 `auto` findings; `all` applies every
`auto` finding, then queues every `confirm` finding for an explicit host approval bound to the
sealed plan; `cutting`/`breaking`/`confirm` never apply without that approval (headless defers) and
`suggest` never applies. On `dev-review-session` the vocabulary is `none|auto|all`: `none`
report-only, `auto` the `--triage` behavior (inline direct fixes, the rest filed as tasks), `all`
fixes every actionable finding inline and files no task. Deprecated on `dev-review` (routes to
`dev-verify --fix`).

### `--until <ref>` — upper bound on a range

<a id="flag-until"></a>

**Anchor:** `#flag-until`.

Upper bound on a range: a git ref on `dev-changelog` (defaults to `HEAD`), or an ISO date on
`dev-find --lens issue` (defaults to now).

### `--source <source>` — agent source to scope the operation

<a id="flag-source"></a>

**Anchor:** `#flag-source`.

_(Removed 2026-08-24, HA-S1 0661.)_ The only two commands that consumed this flag;
`dev-find-issue` (later a `sp:history-anatomy` forwarder, since removed) and `dev-history-load` (deleted) no
longer declare it, so the entry is dead and removed. The underlying `spur history` surfaces
retain their own `--source` handling.

### `--status <s>` — filter by task or feature status

<a id="flag-status"></a>

**Anchor:** `#flag-status`.

Filter the operation by canonical status (`dev-wrap --all` default `done`; `dev-refine --all` to target a
specific task status slice; `dev-gtd` accepts a comma list of canonical task or feature statuses —
`backlog`, `todo`, `wip`, `testing`, `active`, `verifying`, `blocked` — to intersect the resolved sweep set).

### `--skip-shippable` — skip the shippable check

<a id="flag-skip-shippable"></a>

**Anchor:** `#flag-skip-shippable`.

Skip the shippable guard on verify-family commands (`dev-verify`, `dev-verify --all`). Used when
verifying a task whose artifact is intentionally not yet shippable (e.g. a doc-only task).

### `--no-summary` — skip the execution summary

<a id="flag-no-summary"></a>

**Anchor:** `#flag-no-summary`.

Skip the measured execution summary that run commands (`dev-run`, `dev-run --all`) print by default
once the run settles: per-stage (or per-run) time, operator wait, tool calls and total / non-cached
tokens from the host transcript. Procedure: [dev-operations.md § Execution summary](dev-operations.md#execution-summary).

### `--skip-design` — omit the design package

<a id="flag-skip-design"></a>

**Anchor:** `#flag-skip-design`.

Omit the design package (system-design satellite + task `### Design`) on planning commands
(`dev-plan`, `dev-idea`). The task is created without the design section; refine supplies it later.

### `--skip-plan` — create features without tasks (dev-idea)

<a id="flag-skip-plan"></a>

**Anchor:** `#flag-skip-plan`.

`dev-idea` stops once its features exist with Goal, Scope and AC. No feature gets a design or tasks, and
nothing is delivered, so it implies `--skip-run`. Omitted (the default), every feature the idea produced
is planned into tasks. Plan one later with `/sp:dev-plan --feature <id>`.

### `--from-file <path>` — read the idea from a file (dev-idea)

<a id="flag-from-file"></a>

**Anchor:** `#flag-from-file`.

`dev-idea` reads the idea text from `<path>` instead of the positional argument. Mutually
exclusive with `"<idea>"` — exactly one must be present. The file's contents become the verbatim
idea text, persisted unmodified to `.spur/run/<run-id>-idea-input.md` (0887 R1) and treated as
the authoritative ask by every model-bearing stage prompt. Useful for long or multiline asks
that are awkward to quote (0887 R7).

### `--output <path>` — write the result to a path

<a id="flag-output"></a>

**Anchor:** `#flag-output`.

Write the command's result to a file path (`dev-daily`, `dev-find`, `dev-reverse`) instead of
stdout. On `dev-find --lens issue` (ad-hoc mode) an explicit path replaces the default run-directory write.

### `--merge` — trigger branch cleanup

<a id="flag-merge"></a>

**Anchor:** `#flag-merge`.

Trigger branch cleanup after wrap (`dev-wrap`, `dev-wrap --all`). Irreversible HITL gate — always
pauses, even under `--auto`.

### `--max-retry <n>` — bound the retry loop

<a id="flag-max-retry"></a>

**Anchor:** `#flag-max-retry`.

Bound the retry loop on fix-family commands (`dev-dogfood`, `dev-fixall`, `dev-fixgha`). After `n` consecutive
failed fix attempts, stop and ask the operator rather than looping indefinitely. On `dev-dogfood`
the default is `2` (fix mode) and `--max-retry 0` selects observe-only — matching the backing
`sp:dogfood-testing` skill; the command table and the skill must not drift on this default.
Pipeline-driving or mutating testees require explicit `--max-retry`; the gate classifies the
testee, and observe-only bounds driver writes while the testee may still mutate. `dev-dogfood`
normalizes only the outer single-dash spelling (`-max-retry n`) and validates a non-negative
integer before dispatch; an inner testee `--max-retry` never acknowledges the outer gate.
Arbitrary shell testees whose mutation the classifier cannot rule out (`unclassifiedMutation`)
require the same explicit acknowledgement.

### `--no-push` — commit locally, stop before push

<a id="flag-no-push"></a>

**Anchor:** `#flag-no-push`.

Commit verified fixes locally. For `dev-fixgha`, suppress every remote mutation including `git push`
and `gh run rerun`, and skip post-push observation. The workflow reports `local-only`, with the local
commit and any residual failure; discovery remains read-only.

### `--max-items <n>` — bound actionable items per sweep

<a id="flag-max-items"></a>

**Anchor:** `#flag-max-items`.

Cap the number of actionable features/tasks processed in one `/sp:dev-gtd` sweep invocation
(default `5`; `10` under `--all`; all linked non-terminal tasks under `--feature`). Closing a
feature whose tasks are all finished does not count. Remaining items stay recorded in the
resumable job-dump handoff for `/sp:dev-job-continue`.

### `--full` — rewrite a `--next` run as full pipeline

<a id="flag-full"></a>

**Anchor:** `#flag-full`.

**Context-specific — two unrelated meanings; do not collapse them.**

- `dev-next`: rewrite a `dev-run … --next` primary dispatch into `dev-run <wbs> --mode full`
  (without `--next`). No effect on non-run routes (warning W-FULL).
- `dev-dogfood`: full report verbosity — the six @1.2 headings stay mandatory on every report;
  `--full` only expands narrative prose (a sparse run still emits all six headings).

The shared spelling is historical. A rename would be the cleaner fix; until then each command's
Argument Flags row states its own meaning and this entry records that they differ.

### `--description <text>` — supply a description

<a id="flag-description"></a>

**Anchor:** `#flag-description`.

Supply a description (`dev-refine` / `dev-refine --all` focus description). Used when the operator
wants to inject a specific framing rather than derive it from context. `dev-idea` takes its idea as
a positional argument, not via this flag.

### `--depth <…>` — depth control (context-specific values)

<a id="flag-depth"></a>

**Anchor:** `#flag-depth`.

**Context-specific — two unrelated value sets; do not collapse them.** Declared on
`dev-brainstorm`, `dev-refine`, and `dev-refine --all`.

**`dev-brainstorm`:** `--depth <basic|detailed|comprehensive>` — breadth vs depth of the ideation
tree (default `detailed`). Unrelated to task-section readiness.

**`dev-refine` / `dev-refine --all`:** `--depth <standard|ready>` — how deep refine must take target
sections (Background, Requirements, Acceptance Criteria, Design, Plan) before SKIP/success.
Orthogonal to `--focus` (which _narrows_ domains) and to `--mode` on other commands.

| Value (refine family)             | Bar                                                                                                                                                                                | `--auto` SKIP behavior                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `standard` (default when omitted) | L3 structural completeness (not empty/placeholder; check-clean for target sections)                                                                                                | **SKIP** when no L3 findings on target sections                                                    |
| `ready`                           | **Implement-ready** freeze: another agent can implement without inventing design (frozen names/APIs or explicit "no new API", anti-patterns, file targets, handoffs, out-of-scope) | **Do not SKIP** on L3-clean alone — audit existing claims, drop invalid issues with their fixes (cancel when none stays valid), run the ready checklist, rewrite sections until the bar is met, then promote `backlog → todo` |

Default for refine stays `standard` so ordinary `refineall --auto` remains cheap. Use `ready` for
multi-package / multi-agent handoffs, flaky-pipeline features where a wrong implement is costly, and
evaluating/correcting an existing task (review-triage filing, stale backlog) whose claims may no
longer hold.
Full checklist: [dev-operations.md](dev-operations.md) § refine (depth ready).

### `--bdd` — use BDD scenarios as the verification lens

<a id="flag-bdd"></a>

**Anchor:** `#flag-bdd`.

Use the task's Gherkin scenarios as the verification lens on verify-family commands (`dev-verify`,
`dev-verify --all`).

### `--triage` — fix small findings, file the rest as tasks

<a id="flag-triage"></a>

**Anchor:** `#flag-triage`.

Review commands (`dev-review`, `dev-review-session`): after the report, bucket every finding once
(direct fix / task / note), apply the direct fixes inline with a targeted check each, and file the
remainder through `spur task` — never fix straight from the raw findings list. Off by default
(report-only). Both file one or more implement-ready tasks sized per cohesive unit, under existing
features ([dev-operations.md § 2. review](dev-operations.md#2-review)); `dev-review-session` keeps
the stricter direct-fix bar (pure docs / one-to-two-line fixes), and there `--triage` is an alias
of `--fix auto` ([`--fix`](#flag-fix)).

### `--worktree [<name>]` — run the batch in an isolated worktree (create or reuse)

<a id="flag-worktree"></a>

**Anchor:** `#flag-worktree`.

On `dev-wrap`, supply the path of an existing retained worktree. This selects landing
recovery. A bare flag is invalid because creating a new tree cannot recover a previous run.

Batch commands plus single-task `dev-run`, review triage and wayfinding (`dev-find`, `dev-refine`, `dev-review`, `dev-run`, `dev-verify`): run the entire driver loop inside an isolated
worktree instead of the operator's working directory. On `dev-review` the flag requires `--triage`
and wraps the review-plus-triage pass
([dev-operations.md § 2. review](dev-operations.md#2-review)). On `dev-find --lens way` isolation is
mandatory: omitting the flag means create mode
([dev-operations.md § 12a. find-way](dev-operations.md#12a-find-way)). One flag, two modes:

- **Create mode** — bare `--worktree` (no value). Cut a fresh branch from the current HEAD's ref,
  create a sibling worktree with a derived name, run the batch there. On a fully successful batch
  the worktree branch is fast-forward-merged onto its base ref, then the worktree is removed and the
  branch deleted; on any failure, halt, or non-fast-forward base, the worktree is **retained intact**
  — never auto-deleted, never auto-merged.
- **Reuse mode** — `--worktree <name>` / `--worktree=<name>`. Attach the batch to a worktree that
  already exists. `<name>` resolves by exact path, basename, or checked-out branch; exactly one
  match must survive or the batch aborts **before any task work**.
  Reuse mode **never creates a worktree** — an unresolvable name is an error, not a create. The batch
  adopts the worktree's checked-out branch (a detached HEAD aborts), adopts or synthesizes the
  `.spur/run/` state marker, and runs. On a fully successful batch the branch is fast-forward-merged
  onto its base ref **but the worktree and branch are retained**; on failure/halt/non-FF the tree is
  retained, same as create mode.

For `dev-run`, [Step 7 — Landing](execution-batch-report.md#step-7--landing) verifies delivery
before completion. `--wrap` uses local fast-forward. `--wrap-pr` replaces local integration with
a verified PR and retains the branch. A dirty or moved base requires an operator decision.

**Ownership rule (one statement, both modes): the flag removes only what it created.** In create
mode the flag owns the tree, so cleanup is its job; in reuse mode the operator owns it, so the flag
merges but never removes. This keeps the continue-the-work loop stable — after a green reuse batch
`baseRef == $BRANCH`, so the same worktree keeps fast-forwarding on the next invocation.

**Value binding.** The following token is consumed as `<name>` **only when it does not begin with
`-`**, so `--worktree --auto` is the bare create form and `--agent`/`--feature`/etc. are never
swallowed as the name. `--worktree=<name>` is the unambiguous spelling. `/sp:dev-next` does not get
the flag (single _step_; not worth the worktree cost — unlike `dev-run`, which isolates a whole
task pipeline), `--worktree --schedule parallel` is rejected (parallel mode already isolates each task
in its own worktree — [execution-batch.md § Parallel isolation](execution-batch.md#parallel-isolation---schedule-parallel)),
`--worktree --schedule auto` resolves to `sequential`
([execution-batch.md § 2.4a](execution-batch.md#24a---schedule-auto-resolution)),
and `--worktree --mode implement` is rejected on `dev-run` (that mode _is_ the pipeline's
implement stage and runs in the driver's tree). The full lifecycle — name resolution, dirty-tree
precheck, creation or adoption, crash-safe marker, merge-or-retain, and `--continue` re-entry — is
specified by the runtime (`WorktreeLaneService` / `FleetIntegrationQueue`), not manual git commands.

---

## `--next` chain contract

The canonical definition lives in the glossary above; this section states the chain's stop
conditions, hop bound, and reporting contract that every declaring command and the router inherit.
These are derived from the per-row `Stop / notes` column in
[routing-table.md](../../next-router/references/routing-table.md), not invented here.

**Chain owner.** `sp:next-router` is the single owner of chain progression. Given a task and
`--next`, it resolves the next dispatch, invokes it with `--next` propagated, and repeats. The chain
does **not** live in the command files — per-command "what comes after me" logic would duplicate the
routing table seven or more times. Commands reference the glossary entry and the router; they do not
describe successors.

**Stop conditions.** A chain running under `--next` halts, cleanly, when any of these is true after authorized remediation. An initial red gate or preliminary non-PASS verdict under `--fix all` starts the
fix pass. Each
is named so the operator can tell **which step halted the chain and why**:

| Halt cause                                                         | Who reports it                               | Report shape                                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A failing gate (lint/type/test/rule)                               | The step that hit it                         | "chain halted at `<step>` — `<gate>` failed: `<one-line cause>`"                               |
| A final non-PASS verdict (PARTIAL/FAIL)                            | The verify step                              | "chain halted at `dev-verify <wbs>` — verdict `<VERDICT>`; see `.spur/run/<wbs>-verdict.json`" |
| A HITL pause (taste gate, irreversible gate, multi-candidate fork) | The step that paused                         | "chain halted at `<step>` — HITL pause (`<which>`); resume after operator input"               |
| Unmet dependencies                                                 | `dev-refine`/`dev-run` precheck or router A2 | "chain halted at `<step>` — unmet deps: `<WBS list>`"                                          |
| Terminal status (`done`, `cancelled`)                              | The router                                   | "chain complete — task `<wbs>` is `<status>`" (distinct from a halt)                           |

A chain that stops at a gate is a **normal outcome, not an error**: it reports where and why and
exits cleanly. It is distinct from a chain that stops because the task is complete — the report
wording makes the two unambiguous (one says "halted at", the other says "complete").

**Hop bound.** A single `--next` chain performs at most **8 primary hops** (router invocations). A
routing cycle, or a task whose status never converges on terminal, would otherwise loop forever.
When the bound is hit the chain stops and reports: "chain halted — hop bound (8) reached at
`<step>` without reaching terminal status; this indicates a routing cycle, not completion." The
bound is sized for the longest legitimate chain (refine → run → verify → wrap is four hops; the
extra four absorb probe short-circuits like `dev-fixall`/`dev-unit`) and is a rule the router agent
follows and reports against, not a counter in code (the router is a prompt skill, not executable).

**Flag vs command disambiguation.** `/sp:dev-next` runs the next step **once** and stops;
`--next` makes any command it is passed to **keep going** until the work is done or a gate stops
it. The two compose: `/sp:dev-next <wbs> --next` is valid but redundant (the flag makes the single
dispatch keep going, which is what re-running `/sp:dev-next` without `--next` would do one hop at
a time). Neither is renamed.

---
