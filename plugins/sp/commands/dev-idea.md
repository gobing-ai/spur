---
description: Plan an idea into features and ready tasks, or deliver it through implementation and verification when automatic delivery is requested
requires: [cli:spur, local-fs]
role: planner
argument-hint: "\"<idea>\" | --from-file <path> [--skip-design] [--agent <inline|auto|name>] [--auto] [--skip-plan] [--skip-run]"
allowed-tools: ["Bash", "Read", "Skill", "AskUserQuestion"]
---

# Dev Idea

Wraps the **sp:spur-dev** skill; the machine is **idea-pipeline.yaml** — the stage
contract below maps to that workflow's transitions.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `"<idea>"` | Vague idea to turn into a feature with AC and tasks. | required (or `--from-file`) |
| `--from-file` `<path>` | Read the idea from a file instead of the positional argument. Mutually exclusive with `"<idea>"` — exactly one must be present. The file's contents become the verbatim idea text (trimmed of surrounding whitespace only). Useful for long or multiline asks that are awkward to quote. | off |
| `--skip-design` | Omit system-design (and its approval gate) and per-task Design. | off |
| `--agent` `<inline\|auto\|name>` | Who runs the model-bearing ideation. Omission and `inline` run `idea-pipeline.yaml` on the engine with `executor=host`, so each stage pauses with a work item this session performs; `auto` tier-resolves an executor and a name pins one, both dispatched as child processes. | inline |
| `--auto` | Accept the pipeline's recommendation at every operator gate (see below). | off |
| `--skip-plan` | Stop after the features: create each one with Goal, Scope and AC, but no design and no tasks. Implies `--skip-run`. | off |
| `--skip-run` | Return the planning handoff without dispatching implementation. With `--auto` alone, continue through verified local delivery. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```
/sp:dev-idea "<idea>" | --from-file <path>
  [--skip-design]                # design package off (system-design + task Design)
  [--agent <inline|auto|name>]   # inline is the current session; auto/name are async workers
  [--auto] [--skip-run]          # automatic delivery or planning handoff only
  [--skip-plan]                  # features only, no tasks for any of them
```

An explicit request such as “use dev-idea to plan and deliver this idea automatically”
selects this command with `--auto`. An idea description alone selects interactive planning
when this command is invoked. From a shell, pass the canonical command as one quoted
argument to `spur agent run --agent planner`.

There is **no** `--design` force flag. Design is default-on; only `--skip-design` opts out.

**Removed flags:** `--approve-taste`, `--idea-approved`, and `--design-approved` are folded into
`--auto`. If passed, ignore them with a one-line notice; do not treat them as `--auto`.

**Operator gates.** Every gate is a decision point: interactively the gate asks the operator one
[decision brief](../skills/spur-dev/references/decision-brief.md) — the recommended option first, then
options with their reasoning; the operator picks, they never type a yes/no. Under `--auto`
(`profile=auto`) the recorded guard route or the gate's declared evidence binding decides, and the
trace records the answering source. `--auto` takes the recommended option at each gate.

| Gate | Pauses when | Recommendation comes from | `--auto` takes |
| --- | --- | --- | --- |
| idea-eval | after discovery | eval report `## Recommendation` (`proceed` / `reshape` / `drop`); when unparseable, a model answer from the `idea-recommendation` decision | `proceed`/`reshape` → continue; `drop` → cancel; neither → the gate asks, and under `--auto` its `gate-evidence` decision answers (a deferred answer denies) |
| design-approval | after system-design (skipped by `--skip-design`) | recorded design check | PASS → approve; FAIL → still asks |

The AC check and the batch create are deterministic pipeline steps, not gates: `ac-generate`
runs `spur feature check` and routes on the recorded result (a FAIL retries the AC loop, cap 3),
and `batch-create-run` runs `spur task batch-create` and routes on its own recorded result.
Neither ever pauses, under any profile.

Deferred follow-ups never vanish: feature-create files every `[deferred: follow-up — …]` inventory
item as its own backlog feature (or links an existing one) and records it in
`.spur/run/<runId>-idea-followups.json`. Operator-excluded items (`[deferred: excluded — …]`) are
not filed.

Two recorded checks keep features whole; each re-enters its stage with the problems named (cap 3), then
fails the run:

- **Input coverage (discovery):** every statement of the ask must be quoted in the report's
  `## Requirement inventory`, or in `## Input context` when it asks for nothing.
- **Feature substance (feature-create):** every filed follow-up must resolve and carry a real Goal, Scope
  and AC (`spur feature check <id> --as active`). A title-only skeleton does not pass.

The rescue decisions and the gate answers are catalog decision points; their rows and switches
are in [decision points](../skills/spur-dev/references/decision-points.md). With both switches off
(the default) no model is called and a `--auto` run with no parseable recommendation stops at
idea-eval as a denial rather than creating a feature.

Flag → vars: `--auto` sets `profile=auto`, `idea_approved=true`, `design_approved=true`;
`--skip-design` sets `design=skip`; `--skip-plan` sets `skipPlan=true` and `handoffMode=manual`.

## Implementation

- **Publish the generated plan first (1105):** your first tool call — before invoking the skill or
  reading any reference — is `spur workflow show idea-pipeline.yaml --no-logo --format todo --json`
  (the CLI resolves the project→registered→shared layer); then publish every `.plan` row's `text`
  verbatim as the host todo list (the `steps[]` inventory when `.plan` is `null`) before the
  pipeline's first stage.
- **The loop is three moves** (D65 / ADR-140, design `workflow-execution-foundation` §3):
  `spur workflow run` → perform the returned work item → `spur workflow continue`. The engine owns
  every guard, transition and deterministic action; this session never re-executes them.
- Omitted/`inline` — the run dispatches to this host session:
  `spur workflow run idea-pipeline.yaml --vars '{"idea":"<idea>","executor":"host",...}' --json`.
  A host stage returns `{status: "paused", pause: {workItem: {runId, state, skill, prompt, inputs,
  expectFiles, ownedSections}}}`. Write `expectFiles` only after that stage's pause returns: entering a
  stage deletes any earlier copies. Perform that work item natively (or through a native subagent), write
  its receipt (`.spur/run/<runId>/receipts/<state>.json`), and advance with `spur workflow continue <run-id> --answer-text <receipt-path> --json`;
  repeating the same receipt is refused as not-paused, so the resume is idempotent. Repeat until the
  run is terminal.
- `auto`/name — same definition, no `executor` var: the subprocess executor runs each work item.
  Launch `spur workflow run idea-pipeline.yaml --async`, observe with one `workflow trace --follow`,
  and only report cancellation as stopped when `workflow cancel --json` returns `killed: true`.
- `Skill(skill="sp:spur-dev", args="idea $ARGUMENTS")`
- Pass the idea text through every hop **verbatim** — never paraphrase or shorten it in the nested
  `Skill` call or stage prompts; long ideas lose their trailing asks when summarized at the hop.
- The `start` state persists the operator's idea argument (or the `--from-file` contents)
  **unmodified** to `.spur/run/<run-id>-idea-input.md` (0887 R1); every model-bearing stage prompt
  treats that file as the authoritative ask, and the precheck fails the run when it is empty or missing.
- Stage contract (discovery → idea-eval → feature-create → ac-generate → system-design
  (conditional) → design-approval → decompose → batch-create-run → ready-prepare →
  handoff-finalize → optional confirm/dispatch → handoff): `plugins/sp/skills/spur-dev/references/dev-operations.md` § idea.
  The current dispatch hop tags tasks for a running GTD consumer; it does not start execution on a
  rest/offline fleet. Report authorization separately from actual dispatch.

**Plan every feature**

A run plans one primary feature. Unless `--skip-plan` is set, once it reaches `handoff`, plan every other
feature in its ledger in this session, following
[planning workflow § Plan every feature](../skills/spur-dev/references/planning-workflow.md#plan-every-feature).
This applies with and without `--auto` or `--skip-run`, and comes before any delivery. Do not finish by
telling the operator to run `/sp:dev-plan` per feature. End with the feature table that section defines;
a feature without tasks makes the result INCOMPLETE.

**Automatic delivery**

For `--auto` without `--skip-run` or `--skip-plan`, set the existing workflow var `handoffMode=manual`
**before starting** the idea engine. This command owns delivery after terminal handoff.
Follow [daily delivery](../skills/spur-dev/references/daily-delivery.md) in the invoking
session. Complete its delivery preflight before dispatch, run the planned integrated acceptance
proof on the landed tree, and reuse only current eligible full-gate evidence. Cancellation, denial,
or failed planning ends the chain. With `--skip-run`, also set `handoffMode=manual` and stop at the
handoff.
Interactive invocations without these flags preserve the existing handoff policy.

Publish the structured [delivery report](../skills/spur-dev/references/daily-delivery.md#delivery-report)
alongside the handoff, including planning-only, blocked and cancelled outcomes. Report actual task
executors, verification provenance, and the final shippability verdict when delivery ran.
