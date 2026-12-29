---
name: cross-cutting
description: "Extracted section: cross-cutting write rules shared by both halves — every-write-is-CLI-gated, the section-editing body-only workflow, the section-status matrix, and check-before-write. These mechanics apply to all planning and execution writes."
see_also:
  - spur-dev
---

# Cross-cutting Rules

These mechanics apply to **every** write in both the planning and execution halves. The skill
knows *how to think*; the CLI knows *what is valid* — every mutation passes through a CLI verb
that validates before writing.

**Split from `glossary.md`:** this file owns **process rules** (how writes happen, what the Iron
Laws are, what `--auto` does). [glossary.md](glossary.md) owns **term definitions** (what a word
like *spine*, *gate*, or *verdict* means). A rule below may use a glossary term by name; it does
not redefine it.

## MCP-first tool preference (B92, task 1394)

When the session exposes the `sp_*` MCP tools, use them for the corpus reads and writes they cover;
when it does not, use the CLI verb unchanged. Tools listed by name only are exposed too: load them
first (for example with a tool search), then call them. Presence is the signal — never the agent's identity —
so this stays one rule across every platform. Map and CLI-only gaps:
[spur-cli mcp-tools](../../spur-cli/references/mcp-tools.md); which agents see the tools:
mcp-agent-adoption (Spur source: docs/design/mcp-agent-adoption.md).

## Inline-default execution surface

> **This section is the single source of truth for `--agent` value semantics, the executor
> precedence chain, and the `implementAgent` override.** Every other reference (flag-glossary,
> execution-workflow, execution-batch, dev-operations, cmd_agent, cmd_workflow) links here and
> does not restate the contract. The value table below is authoritative; parity with it is
> enforced by `scripts/commands/validate-flag-contracts.ts` (C3a/C3b).

### The one rule

> **`--agent <value>` names *who* does the model-bearing work. The execution surface is derived from
> that choice, never declared separately:** if the named executor is the agent already running this
> session, the work happens inline; otherwise it dispatches a subprocess.

That is the whole contract. `--agent` answers *who*, not *where* — "where" is arithmetic on the
answer. Everything below is a consequence of that sentence, not an additional rule.

**Default: execute the backing skill directly in the current coding-agent session.** Do not invoke
`spur agent run` when no escalation trigger applies and the operator did not select subprocess via
the `--agent` selector. Omitting `--agent` keeps the default — the backing skill runs in the
current session, and eligible model stages may dispatch once to a native subagent (task 0508).
Explicit `inline` resolves identically (0687 R1: inline is the default selector; R2 generalized
native-subagent eligibility from omit-only to all inline resolutions).

> **`--agent inline` (explicit or omitted) is an honest selector, not a dispatch guarantee. On a
> host session the work runs in-session and eligible model stages may use a native subagent (0508,
> as generalized by 0687 R2). A headless dispatch surface (`spur agent run`, workflow `agent.run`,
> serve-side dispatch) cannot host a session; there AgentService substitutes tier resolution and
> warns once naming the resolved executor (0687 R3) — no rejection, no `exit 2`.**

| Value | Who does the work | Derived surface |
| --- | --- | --- |
| `(omitted)` | The agent running this session | Host session — host-controlled; eligible model stages may use a native subagent (0508) |
| `inline` | The agent running this session | Inline host session — identical to omitted (0687 R1); on headless surfaces tier resolution substitutes with a warning (0687 R3) |
| `auto` | The role the caller declared — this command's `role:` frontmatter or the workflow step's `role:` (Layer 1, `plugins/sp/references/roles.md`); with nothing declared, `agent.default`'s role (0542) | Subprocess — a tier-resolved executor pins a specific agent/model, which the host session cannot supply |
| `<name>` (coding agent or configured executor) | That executor | Inline when it resolves to the current session's agent; subprocess otherwise |

The previous `--inline` and `--subprocess` flags (feature H82, task 0413) are collapsed into this
single selector: `--inline` → `--agent inline`, `--subprocess` → `--agent auto`. The old two-flag
form is no longer part of the command surface.

The explicit-rejection carve-out above was superseded by ADR-087 (task 0687): a headless surface
substitutes tier resolution with a warning instead of rejecting — see the substitution blockquote
above and `resolveAgent` in `packages/app/src/services/agent-service.ts`.

### Run-scoped session policy (B7, summary)

When an inline resolution dispatches a native subagent, or a workflow `agent.run` executes, the
run-scoped session policy applies: coder stages default to `session: reuse`; reviewer, planner,
and scribe stages default to `fresh`; a reviewer stage may declare `session: reuse` explicitly.
A runner record without resume capability (`supportsResumeById: false`) forces a fresh dispatch,
and a disabled pinned executor re-resolves once, then starts fresh. Run traces record the session
provenance (`reused | fresh`). This is a summary only: the owning contract is
session-pinned-dispatch.md §4 (Spur source: `../../../../../docs/design/session-pinned-dispatch.md`) with role
semantics in [roles.md](../../../references/roles.md); this section does not restate that
contract.

### Objective triggers override the answer

The one rule resolves operator *intent*. A trigger is a detected *requirement* the chosen executor
cannot satisfy, so it wins regardless:

| Trigger | Subprocess condition | Required report |
| --- | --- | --- |
| **Different model or coding agent required** | The requested `--agent <name>` / model cannot be supplied by the host session. | `trigger 1: different model or coding agent required` |
| **Headless or unattended step** | No live coding-agent session can own the step (scheduled, detached, async worker). | `trigger 2: headless or unattended step` |
| **Durable auditable run record required** | The caller requires a persisted cost/trace/exit-code record. | `trigger 3: durable auditable run record required` |
| **Workspace or credential isolation required** | The work must not share the host workspace or credentials. | `trigger 4: workspace or credential isolation required` |

A trigger selects subprocess when the selector is omitted, `auto`, or a name, and the applied trigger
must be named in the dispatch or result. Inline selections (omitted or explicit — they are now the
same value, 0687 R1/R2) satisfy trigger requirements in-session where possible. When the operator selected a non-current executor and no objective trigger
applies, report `operator override` rather than inventing one of the four. The trigger vocabulary and
evidence standard are owned by
[dispatch-surface.md](../../parallel-execution/references/dispatch-surface.md). If none can be named
and the selector resolves to the current agent, stay inline.

Never hardcode an agent: forward the operator's selector; when none was provided, let
`spur agent run` resolve its configured default.

### Consequence: where the selector is delivered

The one rule says *who*. How the selector reaches that executor depends on where the model-bearing
work lives in the command:

**Single-skill dispatch** — the command's own backing skill is the model-bearing work. Invoke
`spur agent run` exactly once. Strip the outer `--agent` selector from the command placed in the
child prompt; pass it to the outer `spur agent run --agent <value>` instead. Tell the child that the
surface is already resolved and name the trigger / `operator override`. A command already executing
inside that subprocess boundary runs its backing skill in that process; it must not spawn another
`spur agent run` for the same trigger. This prevents recursive dispatch.

**Pipeline wrappers (`dev-run`, `dev-run --all`, `dev-idea`, `dev-plan`)** — the orchestrator is a loop; its *stages* do the
model-bearing work. Interactive omit/`inline` therefore uses the
engine loop: `spur workflow run <file> --vars '{"executor":"host",…}'` executes every guard and
deterministic action on the engine and pauses with one work item per model stage, which this session
performs through the backing skill before `spur workflow continue <run-id> --answer-text <receipt-path>`
advances the run. `auto` or a named executor is merged into per-task `vars.agent` and
`vars.implementAgent`, and the workflow's `agent.run` steps run under that subprocess executor (see
`execution-batch.md` § 3.2). The loop itself continues in the current session.

The host receipt is JSON, not Markdown or a progress note. Follow the
[complete host receipt contract](../../spur-cli/references/workflows.md#host-work-item-receipt)
before the first model stage; create its directory and preserve the current work item's run/state.

This is **the same rule, not an exception**: `--agent` names who does the thinking, and in a pipeline
the thinking happens in the stages. Selecting an executor for a loop that runs no prompts would be
meaningless.

**Fleet executor (0942, ADR-126, opt-in).** A workflow run may opt its `agent.run` stages into the
agent fleet control plane by mapping the pipeline selector to `executor: 'fleet'` (dev-run /
dev-run --all `--agent fleet`). The stage dispatches to a fleet member through the fleet coordination
surface instead of spawning a subprocess; a subprocess fallback happens only when the run declares
`executorFallback: 'traditional'`, and an unavailable fleet otherwise fails the stage explicitly
(0937 `failed-agent`). This is an additional `agent.run` transport — it does not change the
`--agent` selector semantics documented above, and the interactive driver never resolves to it.

**GTD write lanes.** A keyed GTD task dispatch names the existing pipeline variable
`deferFeatureSync: "true"`. Preserve it when starting or continuing that task pipeline. The
serialized integration queue syncs the shared feature after landing; a member must not refresh
the feature file in its lane, where independent task tables and timestamps would conflict.

**Interactive task pipelines invert control into the host session (ADR-047 amendment).**
`dev-run --mode full` and sequential `dev-run --all` with omitted `--agent` or explicit `--agent
inline` run the existing `task-pipeline.yaml` on the host executor — the engine loop above
(`spur workflow run … executor=host` → work item → `spur workflow continue`), with no subprocess —
and never redirect silently to `agent.default`. Interactive **omit** is
**host-controlled and non-subprocess**, but no longer guarantees host-context execution for every
model stage (task 0508): an eligible `agent.run` stage — pure-slash input, non-interactive state,
a native subagent that shares the worktree and whose own declared tools include a shell (see
**Dispatch capability check** below), and a task above the
`estimate_hours` dispatch floor — a small, non-sensitive triage diffstat
(`.spur/run/<wbs>-diffstat.json`, verify only) keeps that stage host-inline (2026-09-15
subagent-dispatch evaluation; the floor and the
resume-over-re-dispatch rule for worker-role continuation stages are owned by
[cross-cutting.md](#inline-default-execution-surface)) — dispatches **once** to that
native subagent and joins before the host reports the work-item receipt; any pre-dispatch eligibility failure falls
back to one host execution, and a failure after dispatch follows the stage's error policy with no
automatic host replay. Inline resolution (omitted or explicit, 0687 R1/R2) keeps the native-subagent
leg for eligible stages. Operator
confirmation actions, `pause: true`, and approve/taste/ask decisions stay host-owned. Each inline
model stage appends `stage <id> executed inline in session <session-id>` to its run log; a
subagent-dispatched stage appends `stage <id> executed via subagent <agent-id> (host session
<session-id>)` instead. `dev-idea` and `dev-plan` also drive `idea-pipeline.yaml` in the host session,
with no native subagent unless the operator explicitly requests delegation. `--agent auto` or a
name, parallel batches, and every headless `spur workflow run` / `spur agent run` use subprocesses;
dev-command workflow subprocesses launch `--async` so cancellation owns a process group and only
`killed: true` means a live run stopped. `dev-run --mode implement` continues to run its single competency in-session under omitted
`--agent` or explicit `--agent inline` (identical values, 0687 R1).

**Dispatch capability check** (task 1719). Before dispatching an `agent.run` stage to a native
subagent, the driver checks the declared tools of the specific agent it is about to dispatch. An
agent is capable when its declared tools include a **shell tool** — `Bash`, or the host's
equivalent. Write and Edit tools are not required: a shell can write run artifacts and run the
Spur CLI (Spur's own agents declare `Bash` without Write or Edit). Read the tool list per host:

- **pi** — the agent file's `tools:` line.
- **Claude Code** — the agent definition's `tools:` line; a missing line means all tools.
- **any other host** — unknown unless the host exposes the agent's tool list.

No shell tool, or a tool set the driver cannot determine, is a pre-dispatch eligibility failure:
nothing is dispatched and the stage runs once in the host session; the driver may instead pick
another available agent that passes this check. The rule never depends on the agent's name. On that
failure the run log reads
`stage <id> executed inline in session <session-id> (subagent <name> not eligible: <no shell tool|tools unknown>)`;
the two existing log lines are unchanged.

### Executor precedence chain (R7)

For workflow-pipeline `agent.run` steps on the explicit/headless subprocess surface, the executor is
resolved in this order; first match wins:

1. **`--agent` / explicit `--vars '{"agent":"<value>"}'`** — the operator's selector, merged into
   `vars.agent` by the command wrapper. This is the highest-precedence input.
2. **`agent.default`** from `.spur/config.yaml` (project layer, then `~/.config/spur/config.yaml`) —
   `spur workflow run` injects it as the `agent` var when `vars.agent` was not set by the caller.
3. **YAML literal `agent:` in the pipeline file** — the last-resort fallback declared in the
   workflow YAML. Every shipped pipeline declares `agent: "auto"`, so this rung resolves through
   the role/tier ladder instead of pinning an executor name; it fires only when no
   `agent.default` is configured anywhere.

`--agent auto` tier-resolves an executor (stage `model_policy` → `agent.default` → tier priority)
**before** merging, so it enters the chain at step 1 already resolved to a concrete name.

**Stage routing (`agent.routing`).** When this policy is enabled, pass `auto` through literally for
task, verify and idea pipelines; do not resolve it first, because a concrete name counts as a pin. The
minimum tier of each design, implement, verify and repair stage is then the first match of: explicit
executor pin, `agent.routing`, `agent.roles` tier, stage-registry seed. The policy applies only to
dispatched runs. Work done by the host session (`--agent` omitted or `inline`) keeps the session's model.
On a headless workflow surface, explicit `--agent inline` substitutes tier resolution with a warning
(0687 R3) instead of rejecting — it resolves exactly like an omitted flag. Interactive pipeline wrappers
consume both inline resolutions identically (0508 eligibility as generalized by 0687 R2) before this
chain and use the host driver. Omitting the flag on a headless surface forwards nothing, so the
spawned step resolves to `agent.default` (step 2) or the YAML literal (step 3).

### Implement-only executor override (R6)

`task-pipeline.yaml` declares a separate `implementAgent` var. The `implement` state's `agent.run`
step reads `${vars.implementAgent}` instead of `${vars.agent}`, so an operator can pin the
implement hop to one executor while the remediate and review hops keep the default agent:

```bash
# Pin implement to a specific executor; other hops keep agent.default / YAML literal
--vars '{"implementAgent":"omp-zai"}'
```

All other `agent.run` steps (remediate, review) read `${vars.agent}`. `implementAgent`
applies **only** to the implement hop. **The `--agent` flag forwards into BOTH `agent` and
`implementAgent`** at the execution-batch boundary (§3.2), so a pinned `--agent X` reaches every
hop including implement. To pin ONLY implement to a different executor while other hops keep the
default, pass `--vars '{"implementAgent":"..."}'` separately (task 0483 R2).

### Executor exhaustion is survivable, not a pin-away problem (task 0482 R1/R5)

Every executor can exhaust its provider quota — **including `omp`/Claude**, which enforces its own
5-hour rolling limits. No executor is exempt from hard limits, so "pick a safe executor to pin" is
not durable guidance: pinning one converts a recoverable failure into a rarer, unhandled one. The
pipeline survives exhaustion automatically — a dispatch that fails with a 429/quota body is
classified as `resource-exhaustion`. It moves first to an executor on another provider account at the same
tier, then to the stage's next eligible tier, **even when the run started from a pinned executor**. The pin chooses where a run *starts*; it does not disable
recovery (0482 R1). To confirm recovery is wired, watch the run log for
`Escalating: <executor> (tier <t>) failed with resource-exhaustion; retrying on <executor>` — that
line, not quota state, is the signal that the fallback ladder fired.

With `agent.routing` enabled, its `quota` block limits the climb. P0/P1 coding climbs at once; other coding
waits for a reset within `max_wait_minutes`, else climbs. `max_climbs` caps climbs per batch. Design and
verification never drop to a lower tier. A wait for a near reset **pauses** the run and names its `spur workflow continue` command: resume that run,
do not relaunch it or pin another executor to get around the wait. When the climb cap is used and no reset
is near, the step **fails** with `quota exhausted: …`: the operator waits or changes the policy.

Do not read provider auth or quota from `spur agent doctor`. The doctor resolves provider keys from
`${PROVIDER}_API_KEY` env vars and cannot see an agent-owned credential store (e.g. omp's models
config), so it historically degraded to `status: usable · auth: no · model: unknown` for GLM-style
executors and was useless as a preflight gate. Feature B4 removed the auth signal from the surface
entirely (no column, no `authenticated` in `--json`) precisely so nothing can read it by mistake;
the precheck probe classifies on usability alone. Preflight availability does exist — as a
separate, owned surface (session-pinned-dispatch.md §3.4): `spur agent usage` captures provider
quota windows into a durable snapshot, the availability drain derives `quota.exhausted` /
`quota.recovered` observations from it, and `spur agent doctor` renders the provenance (`owner`,
`since`, `reason`, snapshot `age`). A snapshot older than `agent.usage.maxAgeMs` renders `stale`
and never enables an executor. Usability (doctor) is not authentication, and neither is a live
quota guarantee — the signals stay distinct. Mid-run exhaustion is still detected by the
escalation classifier; the preflight surface informs planning, it does not replace the in-run
detector.

### Explicit subprocess surfaces are unchanged

Direct `spur agent run` invocations are always subprocess execution. A workflow launched through
`spur workflow run` executes `agent.run` actions as subprocesses. Those surfaces already express an
explicit process boundary and retain their existing resolution, output, timeout, and trace
contracts. The interactive task wrapper does not change the YAML or engine; it reads the YAML as
SSOT and interprets the actions in-session before any workflow subprocess exists. It records inline
provenance without fabricating an `AgentRunTracedResult`.
`spur agent run` resolves omitted or explicit `inline` through tier substitution on its headless
surface and emits one warning naming the concrete executor; `auto` tier-resolves without the inline
warning. Interactive dev wrappers consume inline before this boundary, so they never spawn it.

### Inline trade-off

Inline avoids process startup and preserves the host session's context and tools. Relative to
subprocess dispatch it provides **no isolated workspace**, **no per-stage subprocess action
record**, **no independent timeout or abort boundary**, and **no tier-selected executor**: the
executor is the current coding agent. Interactive pipelines retain a run log and session provenance
through the host executor; task pipelines additionally record a task run-link. If process isolation or an independently killable
stage is required, select the subprocess path (`--agent auto` or `--agent <name>`).

## Shared startup contract (task 0814 R1/R3/R4/R6/R7/R8)

The workflow-backed dev commands (`dev-run`, `dev-run --all`, `dev-refine --all`, `dev-verify --all`) share one
startup order. The order is load-bearing and applies on both the host executor and the subprocess
path. Runs that resolve a workflow definition publish the generated plan as their first action
(1105 R1); skill-only operations (refine/verify batches with no nested workflow) display their owned
procedure and do not fabricate a workflow YAML.

1. **Publish the generated plan first (1105 R1), before readiness and isolation.** Resolve the
   selected workflow through the same resolver execution uses and run `spur workflow show
   <resolved-file> --no-logo --format todo --json`; the projection reads the definition and executes
   nothing, so publishing it first is safe. Publish every `.plan` row's `text` verbatim (`A Prepare`,
   `B Implement`, `B1 … · precheck`) as the visible host list — never hand-write rows or copy state
   tables into prose. `.plan` is `null` for unannotated workflows: those keep the flat `steps[]`
   inventory with `columnLabel` labels; the skill-only refine/verify batches keep the bootstrap rows
   below.
2. **Quick deterministic readiness (R2) — plan row A1, before isolation.** Evaluate `quickReadiness`
   (`spur task preflight <wbs> --operation <op>`) with the operation, status, filtered-set size, and the
   selected matrix required/present sections + content-policy findings. This is an admission decision
   (runnable / needs-refinement / blocked / skipped / invalid), never an implementation certificate.
3. **Isolation (R3) — plan row A2, only when `--worktree` is valid.** After quick readiness and the
   required Git safety checks, create/adopt and switch to the execution tree; confirm absolute cwd,
   branch, base SHA, and ownership. An invalid/empty target, unsupported mode, ambiguous ownership, or
   stale target stops without creating a tree or discarding work. All subsequent tools, agents, corpus
   writes, and run artifacts use the confirmed execution tree.
4. **Bind the published plan to the run digest (R4) — plan row A3.** Validate the step-1 projection
   with `parseWorkflowInventory` and bind it to the run's `__definitionDigest` with
   `assertInventoryIdentity`. Drift or projection failure stops the run before any
   comprehensive/model work — never execute with a misleading plan.

**Bootstrap rows without a generated plan (1105 R1).** `dev-refine --all` and `dev-verify --all` have no
workflow plan (their phases are map I13 fog), so until phases exist they keep publishing a compact
host-preparation checklist immediately, never copied workflow states: A Quick readiness, B Prepare
Git, C Publish workflow plan, D Comprehensive checking.
5. **Load execution detail and run comprehensive checks (R7).** Only after the plan is visible (and
   after isolation when requested) load the full YAML for the active stage and run the owning
   comprehensive gates at their boundaries. Prefer deterministic checks; invoke semantic model work
   only for an identified unresolved requirement/design/evidence question and record its reason.

Quick readiness and plan projection dispatch zero models and execute zero workflow actions. Record a
timestamped event trace under `.spur/run/<run-id>-event-trace.md` (R8) — event ordering,
time-to-first-visible-checklist, time-to-workflow-inventory, confirmed cwd, invocation counts — and
record unavailable measurements as `unknown`, never as invented savings.

## Every write is CLI-gated

Never edit a task or feature file directly. Every mutation goes through:

| Intent | CLI verb |
| -------- | ---------- |
| Create a task | `spur task create` |
| Change status | `spur task update <wbs> <status>` |
| Edit a section | `spur task update <wbs> --section <name> --from-file <path>` |
| Record verify results | `spur task record <wbs> [--solution-from-diff] [--transition <status>]` |
| Create a feature | `spur feature create` |
| Batch create tasks | `spur task batch-create --file <json>` |

## Status transitions in `--next` chains honor the FSM

The interactive `--next` step-chain (`dev-refine → dev-run → dev-verify → done`) moves a task's
status with `spur task update <wbs> <status>` **without `--no-lifecycle`**, so the lifecycle guards
run: `wip → testing` invokes `spur task check --as testing`, `testing → done` invokes
`spur task check --as done`. A guard failure **stops the chain as review-pending** — leave the
task at its current status, surface the blocking finding, do not advance. This is the gate that
keeps a malformed task out of `testing`/`done`.

`--no-lifecycle` is **bookkeeping, not a guard bypass**: `task-pipeline.yaml` suppresses
lifecycle-*run* creation because it is already a run and a nested one would orphan. The structural
gate still runs — `→ testing` and `→ done` invoke `spur task check` regardless of the flag.

**Worktree interaction (1149 R1/R3).** When an interactive `--next` chain runs inside an isolated
worktree (`--worktree`), the un-suppressed transitions create a `task-lifecycle` row in the
worktree DB. When persist-out runs at landing, the terminal row is classified as non-fatal
bookkeeping (`external-key-conflict-bookkeeping`) so it does not block teardown, and the receiving
lifecycle row in the invoking tree is automatically reconciled to `done`.

> **Behavior corrected 2026-08-07.** `--no-lifecycle` previously suppressed enforcement as a side
> effect of suppressing the run record, because the FSM guards live inside the lifecycle workflow.
> Combined with `--force-done` (which waives the verify **verdict** only) it left nothing: a task
> walked `wip → done` carrying L3 errors. Neither flag leaks alone. The CLI now runs the gate
> inline whenever the FSM guard will not. **was: `--no-lifecycle` skipped the check entirely.**

### Bounding context compaction in `--next` chains

Long `--next` chains that run several tasks in **one session** accumulate cross-task context (each
task's full tool transcript, diff, and re-ingested files) and trigger repeated LLM context
compactions. Each compaction is a context rebuild the model must re-ingest and re-reason over; on a
three-task chain this clustered 4 compactions in a single 2.9h run (task 0436 forensics). The
compaction mechanism is an LLM-window property, not a harness bug — the lever is to bound how much
one session accumulates, not to fight the window.

**Guidance for multi-task chains:**

1. **Prefer one `/sp:dev-run <wbs>` per session.** Each invocation starts a fresh context window,
   so a chain of independent tasks naturally bounds compaction. This is the v1, lowest-blast-radius
   change — split the chain by invoking each task separately.
2. **If `--next` chaining must stay in-session**, accept at most one compaction per long session
   and emit a **compact per-task handoff** — a short `local://`-style note carrying only the
   next task's goal + the completed task's done-set (not its full transcript) — so the session does
   not re-accumulate the finished task's context.
3. **Do not re-run full verification for already-done tasks** in a chain (see
   [targeted-test-first](#targeted-test-first-verification-loop)). Re-running the full suite per
   task is the other dominant session-cost driver.

**Target:** a three-task chain completes with **≤1 compaction** instead of 4. This is operator
guidance in the reference, not a codified hook — auto-splitting `--next` is a possible follow-up
but loses in-session continuity for later gates, so it is deliberately not done here.

## Section-editing workflow

The dominant agent write pattern (hot path 2):

1. Generate the new section content to a temp file.
2. `spur task update <wbs> --section <name> --from-file <temp>` — the CLI writes it.
3. Remove the temp file.

This is the only sanctioned path for LLM-generated content to enter the corpus. The CLI
validates the section against the status-section matrix before writing.

**Body-only format** (avoids the corruption class fixed in task 0115):

- **Body-only:** the temp file is the section *body* only — no `## SectionName` heading line.
  The CLI adds the canonical heading (`### SectionName` for tasks). If the temp file starts with
  a heading matching the section name the CLI strips it, but write body-only from the start.
- **No same-level sub-headings:** never use `###` sub-headings inside a task section body (e.g.
  `### AC1 — …`). They sit at the canonical section level and would become phantom sections on
  re-parse; the CLI now strips them with a stderr warning, but write clean. Use bullet lists,
  tables, or `**bold**` labels for sub-structure instead.
- **Never suppress stderr:** run `spur task update` without `2>/dev/null`. Stderr carries the
  diagnostic (including the strip warnings above); suppressing it turns a fixable error into a
  silent exit-1 that wastes a round-trip.

## The section-status matrix

`spur task check <wbs> --json` returns the required and optional sections for the task's
current status. Agents ask "what does this task need now?" with zero tokens by reading the
`--json` output — no need to load and parse the matrix YAML.

## Check before write

Before editing any task file, run `spur task check <wbs>` to see what sections exist, what
is missing, and what format rules apply. The check is the single validation surface:
frontmatter schema, section-status matrix, section format rules, feature traceability.

After writing a section, run `spur task check <wbs>` again to confirm the write introduced no
structural issues (phantom sections, matrix violations) before moving on.

## What belongs in a task file

**A task file is work to be done, not a question to be answered.** Every surface that creates tasks
is bound by this — decomposition, wayfinder, issue-finding, brainstorm exits, review findings,
dogfood follow-ups.

The test is one question: **can an implementer execute this to completion without the operator in the
loop?**

- **Yes → it is a task.** It has a definite outcome, and `### Requirements` states observable results
  that `spur task check` and verify can be judged against. Writing code, extending tests, running a
  measurement, producing a documented inventory, migrating data — all tasks, whether or not they ship
  production code.
- **No, it needs the operator's judgment → it is not a task.** "Decide X", "choose between A and B",
  "what should the contract be" are decision briefs. They are resolved in conversation with the
  operator, and the *answer* is recorded where the decision belongs — the feature body, an ADR
  (`docs/00_ADR.md`), or the design doc. A task may then be created for the work the answer implies.

**Authoring-contract decisions (task 0584 / ADR-062).** Two fields a task author must get right:

- **External evidence** — evidence that lives outside `spur`'s working tree uses the frozen non-anchor
  form `origin`path`line N` (line OUTSIDE the backticks), e.g.
  `@gobing-ai/ts-llm-jsonl-importer`src/mappers.ts`line 481`. In-repo evidence uses the repo-relative backtick form `path:line`. Reviewer-facing convention —
  nothing resolves anchors mechanically. See `ac-style-guide.md` and the
  `code-verification` skill for when each applies.

**Why this is a rule and not a preference.** A decision filed as a task sits in `spur task list` and
in a feature's Tasks table looking like queued work. It gets handed to an implementing agent, which
either stalls or invents the decision and calls it done. It also inflates task counts, which is how
an over-decomposed batch hides. The corpus is a work queue; a question in it is a queue defect.

**Open questions do not live in task files either.** `### Q&A` records decisions that are *closed* —
"we chose X because Y", "deferred with reason Z". If a task's `### Q&A` or `### Design` still contains
an unanswered question at the point of handoff, the task is not ready: close the question with the
operator first, or state the assumption explicitly and proceed. An implementer must never have to
guess which of two designs was intended.

## Task sizing: cohesion before hours

Applies to **every** surface that authors more than one task in a sitting — decomposition,
wayfinder charting, issue-finding, brainstorm exits, dogfood follow-ups, review findings. Ceremony
cost is **per task** (precheck, implement, test, review, approve, verify, record, done, plus a
verdict artifact), so an over-split batch pays that cost repeatedly for a diff the reviewer reads
once.

Before creating a set of tasks, apply the two dimensions in order:

1. **Cohesion — is the split legitimate at all?** Candidates that would edit the same file surface,
   or that must be read together to be judged, are **one task** — even when each would be a
   respectable size alone. Merge them.
2. **Hours — is the resulting cohesive task too large?** Only once cohesion permits the split do the
   hour knobs bound it. Above `force_decompose_above_hours`, size overrides cohesion.

Sharpness is not sufficient justification for a separate task. A question can be sharp, need real
work, and still belong to a sibling's session.

Full treatment, the worked example, and the tunable knobs:
[`../../spec-decomposition/references/decomposition.md`](../../spec-decomposition/references/decomposition.md).

## One writer per working tree (task 0487 R5/R6)

**One agent session writes a given working tree at a time.** Two sessions in the same tree do not
merge — they overwrite. Nothing detects it: the second writer's edit simply reappears after the
first reverts it, and the symptom reads as a model regression. During the 0486 drive a background
Codex session (PID 4087) re-applied a reverted change three times before a live-process check found
it, costing ~10 minutes of misdiagnosis.

- **Parallel agent work uses runtime worktree lane isolation** — one branch and one lane per task (`WorktreeLaneService`, `FleetIntegrationQueue`), merged via the runtime integration queue.
  back through the WT-4 sequence above. Not two agents, one checkout.
- **Suspect a second writer** when an edit you just made is gone, or a reverted change returns.
  Check for live agent processes before blaming the model.

**Commit per task.** Start each task on a tree clean of other tasks' implementations. A dirty tree
mixes two tasks' evidence into one diff — 0486's run launched on top of 0485's uncommitted work
across nine files, forcing a commit-0485-first detour mid-pipeline, and the mixed diff is what the
implement stage then conflated. The pipeline precheck prints a WARNING with the file list when the
tree has uncommitted non-corpus changes; treat it as a stop-and-commit, not noise. It warns rather
than blocks because a legitimately in-progress tree is the operator's call.

## Long-running commands: launch detached, wait bounded

Applies whenever a step runs a command that takes minutes — full gates, coverage passes, e2e
rehearsals, engine runs. KK's post-0.4.30 history analysis (2026-11-10) shows the failure mode:
implement sessions spent **88 minutes in literal `sleep` calls plus 28 poll loops** babysitting
~18-minute gates, and one rehearsal session emitted **3,455 near-identical poll messages over 14.5
hours** while hand-dispatching LLM stages as background tasks.

- **Start it detached, then wait once, bounded.** Background the process with a log file
  (`cmd > .spur/run/<name>.log 2>&1 &`), then use a single bounded wait — one tail after the
  expected duration, or `spur workflow trace <run> --follow --timeout 600000` for engine runs.
  Never loop `sleep 30` turns or re-report the same wait in a fresh message.
- **Multi-dispatch flows run as a workflow DAG.** A rehearsal driving several LLM stages
  (curate → write → judge → revise) belongs in `spur workflow run` so the engine owns dispatch,
  timeout, and retry — the session orchestrates, it does not babysit.
- **Cheap tiers between phases, full gate at the boundary.** A full-repo gate costs 15–19 minutes
  in a mid-size monorepo; interleave the light tier and reserve the full pass for the quality
  boundary (see [`../../spur-check/SKILL.md`](../../spur-check/SKILL.md)). The task pipeline does this
  deterministically (1322): recheck visits triage through the affected-scope light tier first —
  a red tier fails the visit without paying the full chain, and a selection that touches a shared
  package or an unmapped path falls back to the full suite rather than trusting the tier.
- **Gate output persists at a known path.** The pipeline's gate step tees its output to
  `.spur/run/<wbs>-gate.log` (1322 R1); wait once, bounded, then read the log — never sleep-poll
  a running gate. A failing gate carries that resolved path in its step result (`data.logFile`),
  so remediation reads evidence without re-running anything (1322 R4).

## Iron Laws

Seven non-negotiable invariants for the spur-dev lifecycle. These are laws, not guidelines — a
violation is a defect in the run, not a style choice. Every competency skill and the spine consume
them; they live here because they cross every phase boundary.

1. **NEVER skip the verification gate.** A task is not done until `spur task check <wbs> --as done`
   returns PASS and every AC scenario has a corresponding verify command that exited 0. "I tested it
   manually" is not verification evidence.
2. **NEVER write to task/feature corpus outside the `spur` CLI.** Direct file edits to
   `docs/tasks2/*.md` or `docs/features/*.md` are forbidden. The only exception is working memory
   under `.spur/memory/`. Every other mutation goes through `spur task` / `spur feature` so the
   schema, matrix, and traceability guards run.
3. **NEVER mark a task done without a PASS verdict.** `testing → done` requires
   `spur task check --as done` PASS and a recorded verdict. PARTIAL or FAIL verdicts leave the
   task at `testing` and surface to the operator.
4. **NEVER proceed past a failed gate without explicit operator approval.** A failed
   `feature-check`, `batch-create`, `precheck`, `review`, or `verify` stops the run. The operator
   decides whether to fix-forward, rework, or abort — the agent does not auto-retry past a failure.
5. **NEVER suppress gate failures with `--no-verify`, `--force`, or new `biome-ignore` /
   `eslint-disable` suppressions.** Suppression is a silent bypass. If a gate fails, fix the root
   cause. A suppression added solely to silence a gate is a defect, not a fix.
6. **NEVER create a standalone PM skill or command.** Product-management judgment lives in
   `product-planning.md` as a lens applied during intake and decomposition. No `sp:product-management`
   skill, no `/sp:prd-*` commands, no `sp:super-pm` agent — unless a later task proves a stable,
   distinct routing value (ADR-022).
7. **NEVER claim completion without fresh verification evidence.** "Tests pass" must be backed by
   the actual `spur self exec test` tail pasted into the record. "Lint clean" must be backed by
   `spur self exec lint` output. Stale evidence from a prior run is not evidence — re-run the gate and
   paste the current output.

## Verification Before Completion

A universal honesty gate that applies to **every** completion claim, not only the pipeline verdict:
**no "done / passing / fixed / works / ready" claim without fresh verification evidence** — the
command *and* its output, run **this turn**. Iron Law 7 states the invariant for the corpus record;
this section generalizes it to every claim an agent makes, in any skill, at any phase.

**The rule.** Before you write or say a task or step is complete, working, or fixed:

1. Run the check that proves it (the test, the build, the lint, the actual command).
2. Paste the command and its real output (or the relevant tail) into your report.
3. Only then make the claim — and phrase it against the pasted evidence, not against your expectation.

"I ran it earlier" is stale. "It should pass" is a prediction, not a result. A subagent's "success"
line is a claim to re-verify, not evidence to forward. Re-run and paste.

**Red Flags — an unverified claim is usually hiding behind one of these:**

| Red flag | What it usually means |
| --- | --- |
| "This should work" / "this will pass" / "probably fine" | You are predicting, not reporting. Run it and paste the result. |
| Expressing satisfaction ("great, that's done!") before any check ran | Relief is not evidence — the check has not been run this turn. |
| Forwarding a subagent's "success" without re-running its gate | You are trusting a claim, not verifying it. Re-run the check yourself. |
| "Tests pass" with no pasted command + output | Unbacked. Stale or imagined green is the default failure mode. |
| Marking done while any check was skipped, `.skip`'d, or commented out | A skipped check is an unknown, and "done with unknowns" is not done (fail loud). |
| "I fixed it" from a single non-reproduced success | One lucky run is not a fix. Reproduce, fix, then re-verify. |

This rule is behavioral, not CLI-enforced — the competency skills carry it into their own steps: the
verify step (`sp:code-verification`) enforces it hardest, and the implement (`sp:code-implementation`)
and test (`sp:code-testing`) steps apply it before claiming their work complete.

### Targeted-test-first verification loop

The verification loop must run the **narrow** test before any full-suite gate, so iterating on a
failing test does not re-run the entire workspace on every attempt. This is the single biggest
verification-loop cost driver (task 0436 forensics: 12 `bun test` + 4 full `spur-check` runs while
iterating one task).

**The rule.** When a test fails and you are iterating to green:

1. Run the narrow target first: `bun test <file> --test-name-pattern <test>`. Workspace tests need
   the workspace `bunfig.toml` preload — invoke them as a subshell `(cd <workspace> && bun test …)`
   or with absolute paths, because the shell's cwd persists between calls and a bare `cd` breaks
   later relative-path commands (verifyall session friction, 2026-09-23).
2. Loop on that narrow target until green.
3. **Then** run the single full `spur-check` (or `bun run check`) as the final gate.

**Dependency-aware selection (task 0510 R3).** "Narrow" is not "whatever file I touched" — a change
to a shared surface must also verify its downstream consumers. Pick the targeted tests and
typechecks from the **changed-path matrix** in `code-implementation/SKILL.md` (§ Changed-path
targeted checks): domain changes run affected domain + app/CLI consumer tests and
domain/app/CLI typechecks; app changes run affected app + CLI tests and app/CLI typechecks; CLI
changes run affected CLI tests and the CLI typecheck; shared plugin flag/command contract changes
run their focused structure/parity tests. Run only the applicable rows, then stop — the full
project check is still the pipeline's single final gate, never a per-iteration re-run.

Do not re-run the full suite per iteration, and do not `spur-check` before you have a green narrow
target. **Target:** full `spur-check` runs ≤2 per task (one during iteration, one final) instead of
4 across a chain.

**Isolation rerun for load-flakes (task 1112 review).** Under concurrent fleet load, subprocess-heavy
tests can exceed bun's 5s default timeout. Five such timeouts were seen during 1112, and each one
passed when run alone. A full gate that fails *only* on timeouts in tests outside the change scope
does not earn another full-gate run:

1. Rerun each timed-out test alone: `(cd <workspace> && bun test <file> --test-name-pattern <test>)`.
2. **Green alone** → classify it as a load-flake. Cite the gate failure (test, elapsed ms) and the
   isolated pass receipt in the verify evidence. The original full-gate run stands as the single
   final gate.
   **Exception, a hang is not load:** a spawning test that stops at exactly its limit but takes well
   under a second alone may have lost its child's exit event, and a bigger budget only delays the
   same failure. Check whether the child is already dead while the test still waits; if so, find the
   root cause instead of classifying it (Bun 1.4.3/1.4.4 did this by
   reporting the exit before `Bun.spawn` returned, 2026-12-24).
3. **Red alone**, or a failure that is not a timeout → it is a real failure. Fix it.
4. Give the test an explicit per-test timeout and a WHY comment (see
   `plugins/sp/tests/helpers/cli-surface.test.ts:81`) as soon as EITHER (a) the same test
   load-flakes in two separate runs, OR (b) it times out once **outside the change scope** and then
   passes green alone on three consecutive isolated reruns. **Prefer making the test cheap or
   hermetic first** — a test that hashes the live checkout transitively, or writes a probe file into
   it, should build a `mkdtemp` fixture repo instead of buying a bigger budget
   (`packages/app/tests/workflow/actions/proof-fingerprint.test.ts` is the pattern, 2026-10-13).
   Only then hand the remaining repeat flakers an explicit budget: the suite-wide `--timeout` is
   not the lever, and raising it was measured NOT to help (a 60s suite default still failed 7
   spawn-heavy tests under a host shared with two sibling agent suites, while every one passed
   alone in 0.15-0.3s — 2026-10-13). Waiting for a second gate run to license
   the fix cost 21 minutes on 2026-10-08 (task 1128, the 1058 two-tree canary: 5145 ms then 5967 ms
   against bun's 5000 ms default, green 3/3 alone). Never raise the global timeout, skip the test,
   or loop full-gate reruns.

## Auto-Decision Principles

Seven principles governing `--auto` mode. `--auto` sets `profile=auto` in the workflow vars; the
principles determine which gates route around HITL and which still pause.

1. **Schema-valid → auto-approve.** If the input passes local schema validation
   (`task-batch.schema.json`, BDD validator, frontmatter schema), the gate is entered without
   pausing. The schema is the contract; schema-valid means structurally sound.
2. **Gate-passed → auto-continue.** If `spur task check`, `spur feature check`, or
   `spur workflow validate` exits 0, the run continues to the next state without surfacing.
3. **Tests-green → auto-continue.** If `spur self exec lint` and `spur self exec test` exit 0, the verify step
   continues. A red test suite is a hard stop, not an auto-retry.
4. **Verdict-PASS → auto-continue.** If the verify step produces a PASS verdict, the run advances
   to `record` and `done`. PARTIAL or FAIL verdicts surface to the operator regardless of `--auto`.
5. **Taste-decision → surface to human.** Architecture approval, naming, UX shape, and
   "is this the right abstraction" decisions are taste gates. `--auto` does not auto-resolve them.
6. **Irreversible action → surface to human.** Branch deletion, force-push, schema migration,
   `spur feature update <id> cancelled`, and any `--merge` / `--force` action pauses regardless of
   `--auto`. Irreversible is irreversible.

   **Exception — the runtime worktree batch success path.** The `--worktree --auto` full-batch
   success landing is owned by the runtime (`FleetIntegrationQueue` fast-forward / cleanup): it
   refuses rather than rewriting history when the base ref has moved, and retains the worktree
   and branch intact when fast-forward is impossible. For sequential inline batches the host
   must verify [Step 7 — Landing](execution-batch-report.md#step-7--landing) directly. Fleet
   cleanup authority is limited to fleet-owned lanes. Every other branch-deletion, `--merge` /
   `--force`, force-push, and schema-migration action continues to pause regardless of `--auto`.
7. **Error → stop.** Any unexpected error (CLI crash, schema parse failure, missing file) stops the
   run. `--auto` is not a license to power through errors; it is a license to skip *objective* HITL
   pauses, not to ignore failures.

### The `--auto` routing contract

`--auto` sets `profile=auto`. The workflow YAML transitions must **route around** an auto-resolvable
HITL state **before entry** — the workflow engine does NOT auto-dismiss `hitl.confirm` states. This
is the critical contract: `--auto` is not "auto-click yes on every gate"; it is "use the transition
graph to skip gates whose objective preconditions are already met."

Concretely: an `idea-pipeline.yaml` with `profile=auto` transitions from `feature-check` directly
to `decompose` when the feature-check exits 0, never entering a `hitl.confirm` state for
`feature-check`. But `design-approval` (a taste gate) still enters `hitl.confirm` and pauses,
because there is no objective precondition that can route around it.

**Without `--auto`** (the default), all gates surface to the human — including objective gates.
The operator approves every state transition interactively. This is the safe default; `--auto` is
opt-in for trusted, low-risk runs.

## Pipeline Alignment

The system has multiple pipelines, each owning exactly one lifecycle phase. This section documents
the phase-ownership model, the no-nesting principle, and lifecycle guard respect — the structural
invariants that keep the pipeline set coherent as new ones are added.

### Pipeline phase table

| Pipeline | Lifecycle phase | Entry point | Terminal states |
| --- | --- | --- | --- |
| `idea-pipeline.yaml` | Ideation + planning (vague idea or known slug → feature + AC + task batch) | `/sp:dev-idea`, `/sp:dev-plan` | `handoff`, `cancelled` |
| `task-pipeline.yaml` | Execution (one task → done) | `/sp:dev-run` | `done`, `failed` |
| `wrapup-pipeline.yaml` | Wrap-up (completed tasks → learning + metrics + doc-sync) | `/sp:dev-wrap`, `/sp:dev-wrap --all` | `done`, `skipped` |
| `feature-lifecycle.yaml` | Feature status FSM (entity lifecycle, not a phase pipeline) | `spur feature update` | `done`, `cancelled` |
| `task-lifecycle.yaml` | Task status FSM (entity lifecycle, not a phase pipeline) | `spur task update` | `done`, `cancelled` |

The two `*-lifecycle.yaml` workflows are entity FSMs, not phase pipelines. They guard persistent
entity state transitions; phase pipelines orchestrate work and may invoke lifecycle verbs but do
not replace them.

### No-nesting principle

A pipeline may invoke another workflow through a command wrapper or `spur workflow run` **only at a
phase boundary** — it must NOT inline another pipeline's state graph. Concretely:

- The feature-level batch entry (`/sp:dev-run --all --feature <id>`) dispatches `task-pipeline.yaml`
  per task through the CLI command wrapper, not by inlining the task graph (feature roster →
  execution boundary).
- `idea-pipeline.yaml`'s `handoff` state may output a command for the operator to run
  `task-pipeline.yaml` (phase boundary: ideation → execution).
- `task-pipeline.yaml`'s `implement` state must NOT contain a nested state machine for
  `code-implementation` — it dispatches the competency skill via `agent.run`, not by inlining
  another workflow's states.

Nesting state graphs couples pipelines at the implementation level, making the set unmaintainable
and breaking the "orchestration is configuration" principle (ADR-022). The no-nesting rule is the
structural invariant validated by Phase 3's `idea-pipeline.yaml` design.

### Lifecycle guard respect

New pipelines respect existing lifecycle guards — no new `*-lifecycle.yaml` workflows. Persistent
entity lifecycle legality remains in `feature-lifecycle.yaml` and `task-lifecycle.yaml`. New
pipelines advance entity status only through `spur` CLI verbs, which run the lifecycle guards:

- `task-pipeline.yaml` transitions a task `wip → testing → done` via `spur task update <wbs> <status>`
  (without `--no-lifecycle`), so `task-lifecycle.yaml` guards run.
- `wrapup-pipeline.yaml` does NOT mutate task status — it consumes completed tasks. If it advances
  a feature, it does so via `spur feature update <id> <status>`, running `feature-lifecycle.yaml`
  guards.
- `idea-pipeline.yaml` creates features and tasks via `spur feature create` and
  `spur task batch-create`, which run the lifecycle creation guards.

A new pipeline that needs to mutate entity status must do so through the CLI verb, never by
writing the file directly. This is the seam between phase orchestration (pipelines) and entity
legality (lifecycle FSMs).

## Learning Log Convention

Working learnings are captured in `.spur/memory/learnings.md` — a markdown scratchpad, NOT a
CLI-gated corpus artifact. The `wrapup-pipeline.yaml` `learning-capture` step writes to it.

**Format:**

```markdown
## <YYYY-MM-DD> — Task <WBS>

- **Convention discovered:** <what the agent learned about the project>
- **Error hit and resolved:** <what went wrong, how it was fixed>
- **Pattern that worked:** <approach worth repeating>
- **Gotcha:** <what to watch for in future tasks>
```

**Rules:**

- **Not CLI-gated.** The file is written directly by the wrap-up pipeline's `learning-capture`
  agent.run step. It does not go through `spur task update` or `spur feature update`.
- **Not a validated corpus.** The file is a working scratchpad. Deduplicate reusable lessons in
  existing project learning/context storage. Constitution §8 routes lessons outside that file;
  doc-sync does not promote lessons into governance without operator-authorized §6.8 scope.
- **Append-only within a session.** New entries are appended; existing entries are not rewritten.
- **Grouped by date and task.** Each entry has a date and task WBS header so the operator can
  trace a learning back to its source task.
- **Operator-readable.** Markdown, not JSON. The operator can read and grep this file directly
  without parsing.

## Session Checkpoint Convention

Long-running pipelines write resumable checkpoints to `.spur/memory/sessions/` so an interrupted
run can be resumed. The canonical frontmatter schema below is parsed by
`packages/app/src/workflow/checkpoint-contract.ts` (task 0711): a checkpoint that does not match
it is ignored by routing/cleanup (safe fallthrough) and never reclaimed.

**Format:** Markdown file with YAML frontmatter (canonical field set, task 0711):

```yaml
---
schema_version: 1
session_id: "2026-07-01-0167"
workflow: "task-pipeline"
run_id: "wf_..."
task_wbs: "0167"
feature_id: "I"
phase: "verify"
status: "running"
last_gate: "review-approved"
source_commit: "<full 40-hex HEAD at write time>"
digest: "sha256:..."
generated_at: "2026-07-01T18:30:00Z"
updated_at: "2026-07-01T18:30:00Z"
next_action: "run verification"
artifacts:
  - .spur/run/0167-verdict.json
---

## Session Notes

<free-form markdown: what was done, what's pending, any blockers>
```

Field semantics (enforced by `parseCheckpointMetadata` / `checkpointStaleness`):

- `schema_version` must be `1`; any other value → ignored.
- `status` is one of `running|pending|approved|done|failed|cancelled|skipped`. A terminal status
  (`done|failed|cancelled|skipped`) marks the checkpoint terminal — never resumed, only cleaned
  up once retention expires.
- `source_commit` pins repository HEAD at write time; drift staleness is reported, not hidden.
- `artifacts` lists referenced run files; a missing artifact makes the checkpoint stale.

Investigation consumers may add `investigation_id` and `scope_digest` to the same frontmatter (the
task WBS is not required when `investigation_id` is present). Their body carries the additive
`spur.investigation-resume/v1` payload from
[investigation-continuation.md](investigation-continuation.md), including frozen scope items,
source revision, evidence status, open questions, and next actions. The existing checkpoint parser
and staleness gate validate owner/scope/source/artifact identity; workflow state remains authoritative.

**Writer cadence (0784 R4).** There is exactly one canonical writer: the `task-pipeline` done
state's terminal checkpoint (`status: done`, real HEAD, run id from `$__runId`, and `$wbs`-expanded
artifact paths). It is a plain `shell` step — checkpoints are working memory, not CLI-gated corpus.
The `wrapup-pipeline`, and `idea-pipeline` pipelines (plus the since-retired `feature-dev`) used to echo pseudo-checkpoints
("checkpoint: <workflow> done ...") that violated the canonical schema; those writers were removed
in 0784 — the persisted run row is the authoritative terminal record, and a non-canonical echo
cannot be resumed, routed, or reclaimed safely.

**Engine state vs checkpoint status (0784 R3).** The persisted run row's status is authoritative;
a checkpoint's `status` is an advisory projection written by consumers. On resume
(`workflow continue`), a checkpoint associated with the paused run must project a nonterminal
engine state — `pending`, `running`, or `approved` are accepted; `done`/`failed`/`cancelled`/
`skipped`, a missing status, or any unknown value refuse the resume with a named reason. The
engine owns no persisted `paused` checkpoint status.

**Write checkpoints after:**

- Terminal task completion in `task-pipeline` (the canonical writer above).
- Any additional consumer-specific checkpoints you genuinely need for local resume; keep the
  canonical schema — non-canonical files are ignored by routing and cleanup.

**Read checkpoints when:**

- `/sp:dev-run --continue` or `/sp:dev-run --all --continue` is used.
- The operator asks to resume a task or feature.
- A workflow run is paused and later continued (`spur workflow continue <run-id>`). Resume
  validates freshness in the run's recorded launch workdir (0784 R1/R3): artifacts resolve relative
  to that workdir, and git HEAD is probed there — never in the ambient process cwd.

**Rules:**

- **Not CLI-gated.** Checkpoint files are written directly by the pipeline's checkpoint action
  (a `shell` step that writes to `.spur/memory/sessions/<session-id>.md`). They do not go through
  `spur task update`.
- **Canonical schema.** The frontmatter above is the contract (task 0711 R1). Non-canonical or
  malformed checkpoints are ignored by the router and kept (never silently deleted) by cleanup.
- **Retention.** Terminal checkpoints older than `workflowLogRetentionDays` with no active run are
  reclaimed by `spur workflow clean` (task 0711 R5–R8); non-terminal checkpoints are always kept.
- **Not a validated corpus.** Checkpoints are working memory. They are overwritten when a session
  resumes and re-checkpoints. They are NOT authoritative task state — the task file and the
  persisted run row are.
- **One file per session.** The `session_id` is `<date>-<wbs-or-feature>`. A resumed session
  overwrites the same file.
- **Operator-readable.** The YAML frontmatter is machine-parseable; the body is free-form markdown
  for the operator to scan.

## Design Approval Gate

The Design Approval Gate is the taste gate between system design and decomposition in the
`idea-pipeline.yaml`. It is a HARD gate — no downstream state proceeds without design approval.

**Two layers:**

1. **Brainstorm design summary (always recorded).** The `discovery` state's `sp:brainstorm` dispatch
   always records a design summary in the brainstorm artifact. This is the "nothing is too simple"
   pattern (Phase 1, task 0168 R3) — even trivial ideas get a one-paragraph summary. The summary is
   the contract between ideation and execution.

2. **System design approval (taste gate, conditional).** When `system-design` runs (determined by
   the `needs_design` signal), the `design-approval` state pauses for the operator to approve the
   architecture. This is a taste gate, NOT an objective gate — `--auto` does NOT auto-approve it.

**Auto-mode behavior:**

- `--auto` routes around taste HITL states BEFORE entry only when the matching pre-clear vars are
  true. On the planning commands (`dev-idea`, `dev-plan`) CLI **`--auto`** sets `profile=auto`,
  `design_approved=true`, and `idea_approved=true` — the planning exception to Auto-Decision
  Principle #5 (reversible corpus writes; see flag-glossary `--auto`).
- The bypass still follows the evidence: idea-eval continues only on a `proceed`/`reshape`
  recommendation (`drop` cancels, missing pauses) and design-approval only on a PASS design check.
  Direct `spur workflow run` callers that leave the pre-clear vars `false` keep both taste pauses.
- The brainstorm design summary is ALWAYS recorded, regardless of `--auto` — `--auto` does not
  bypass the "nothing is too simple" pattern.

**The `needs_design` signal routing:**

The signal is emitted by the `discovery` state's brainstorm dispatch and written to
`.spur/run/idea-needs-design.json`. A deterministic shell action at the end of the `ac-generate`
and `feature-check` onEnter lists (0945 R2) folds `design` × `needs_design` once into
`.spur/run/<runId>-idea-design-route.txt` (`design` | `skip`; missing/corrupt JSON fails safe to
`design`) and the two recorded check statuses into `.spur/run/<runId>-idea-ac-ready.status`
(`PASS` only when both are PASS). The transition guards read those derived files to determine
routing — they never re-derive the signal inline (0769):

| `design` var | `needs_design` signal | Route |
| --- | --- | --- |
| `skip` | (ignored) | `decompose` (skip system-design; brainstorm summary still recorded) |
| `auto` | `true` | `system-design` -> `design-approval` -> `decompose` |
| `auto` | `false` | `decompose` (skip system-design) |
| `auto` | (missing) | `system-design` (ties lean design) |

There is no `design=force` / `--design` path. See [brainstorm/SKILL.md](../../brainstorm/SKILL.md) §
"Design Approval Gate" for the brainstorm-side contract (6 patterns + `needs_design` criteria).
