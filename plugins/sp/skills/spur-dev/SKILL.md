---
name: spur-dev
description: 'The thin orchestration spine for the planning→execution lifecycle: intake, feature-check/batch-create gates, the execution pipeline (precheck→implement→gate⇄remediate→review→done), catalog decision points, HITL gating. Dispatches competency skills; never inlines them. Triggers: "run the pipeline", "drive this task", "plan a feature end to end", "continue the pipeline run", or operating the full lifecycle.'
requires: [cli:spur, local-fs]
license: Apache-2.0
metadata:
  author: spur
  version: "1.2"
  platforms: "claude-code,codex,openclaw,opencode,antigravity"
  interactions:
    - pipeline
  halves:
    - planning
    - execution
  planning_steps:
    - intake
    - feature-create
    - ac-generation
    - feature-check-gate
    - decomposition
    - batch-create-gate
    - design-doc
    - refine
  execution_steps:
    - precheck
    - implement
    - gate
    - remediate
    - review
    - done
  openclaw:
    emoji: "🔄"
---

# Spur Dev — The Orchestration Spine

`sp:spur-dev` is the **thin orchestration spine** that drives the full planning→execution lifecycle.
It converts vague intent into shipped work by _orchestrating_, not by doing the work itself: it runs
the gates (feature-check, batch-create) and the execution pipeline with human-in-the-loop control,
and **dispatches deep competency skills** for each unit of work — it never inlines them. Every write
to the corpus goes through a CLI verb that validates before writing.

**Ownership (ADR-054).** This spine owns multi-step lifecycle orchestration — intake, gates,
decomposition, pipeline runs, HITL pauses. CLI noun/verb/flag semantics, including
status-transition verbs, are the facade's (`sp:spur-cli`), never this skill's.

**The competencies the spine dispatches:**

| Unit of work                         | Competency skill                                                        |
| ------------------------------------ | ----------------------------------------------------------------------- |
| Design / ADR judgment (shape a task) | `sp:sys-architecture`                                                   |
| Feature/spec → task batch            | `sp:spec-decomposition`                                                 |
| Implement to spec                    | `sp:code-implementation`                                                |
| Coverage / test extension            | `sp:code-testing`                                                       |
| Review (multi-dimensional)           | `sp:code-verification` + `sp:functional-review` + `sp:code-improvement` |
| Test-first discipline (composed in)  | `sp:test-driven-development`                                            |

CLI verb usage for any `spur` noun lives in the `sp:spur-cli` facade. This spine owns only the
lifecycle, the gates, and the section-write contract (`cross-cutting.md`).

## The two halves at a glance

**Planning half** — vague description → validated, decomposed feature:

```
vague description
  → intake (clarify scope, constraints — prompt work)
  → spur feature create … ; AC authored/generated (host-inline competency, BDD templates)
  → GATE: spur feature check   (BDD validator; loop until clean)
  → decomposition (prompt work) → task-batch JSON
  → GATE: task-batch.schema.json + spur task batch-create (atomic: all-or-nothing)
  → design doc (conditional: seam heuristic; opt out with --skip-design) → docs/design/<slug>.md + 04 index
  → refine (per task, just-in-time, before execution)
```

Full procedure: **[references/planning-workflow.md](references/planning-workflow.md)**.

**Execution half** — one task through the pipeline:

```
pick task (spur task list --json)
  → interactive omit/inline: spur workflow run … executor=host → perform each returned work item
  → explicit/headless executor: spur workflow run task-pipeline.yaml --vars '{"wbs":"<wbs>"}'
  → on HITL pause: surface to operator; resume the selected driver from the paused state
```

The pipeline (`kind: state-machine`) runs the work loop:

```
precheck → implement[⇄escalate(HITL)] → gate[⇄remediate] → review → done | failed
```

**Escalation contract (0933).** The implement agent may pause on an operator question: it writes
`.spur/run/<wbs>-question.md` and exits 0; the `escalate` hop surfaces it via HITL and pauses the
run. Resume with `spur workflow continue --answer-text <answer>` — the guard appends the Q/A to
`.spur/run/<wbs>-escalation.md` and re-enters implement (transcript via `--escalation-file`).
`maxEscalations` (default 2) bounds the loop; exhausted or empty answer → `failed`. Implement only.

`agent.routing` adds `design → design-approval` to dispatched runs:
[cross-cutting.md](references/cross-cutting.md).

**Decision points.** Gate failure class and approval are recorded
`spur decision` answers with deterministic fallbacks, read by the next guard. Report the row; never
re-judge it: **[references/decision-points.md](references/decision-points.md)**.

Full procedure: **[references/execution-workflow.md](references/execution-workflow.md)**.
Host executor: `spur workflow run` with `executor=host` → work item → `spur workflow continue`.

## Bootstrap reads

Read this `SKILL.md` plus your mode's files below before the first dispatch; everything else under
`references/` is on demand; the per-task procedure lives in `execution-workflow.md`/`execution-batch.md`
(budgets: `plugins/sp/tests/bootstrap-budget.test.ts`, task 1128).

- sequential-inline: `references/execution-batch.md`
- --worktree: `references/execution-batch.md`
- --schedule parallel: `references/execution-batch.md`

`--schedule auto` reads as sequential-inline until § 2.4a resolves it.

## Step routing

Each step delegates to a CLI verb and is documented in exactly one reference file. Read the
reference for the half you're operating; do not duplicate its content here.

| Step                       | Half      | CLI gate                                                                                  | Reference                                                                                                                               |
| -------------------------- | --------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Intake                     | planning  | — (prompt work)                                                                           | [planning-workflow.md](references/planning-workflow.md) · [product-planning.md](references/product-planning.md)                         |
| Feature create + AC        | planning  | `spur feature create`                                                                     | [planning-workflow.md](references/planning-workflow.md) · [ac-style-guide.md](references/ac-style-guide.md)                             |
| Feature check gate         | planning  | `spur feature check`                                                                      | [planning-workflow.md](references/planning-workflow.md)                                                                                 |
| Decomposition (dispatch)   | planning  | `task-batch.schema.json`                                                                  | `sp:spec-decomposition` competency — the spine dispatches, does not inline                                                              |
| Batch-create gate          | planning  | `spur task batch-create`                                                                  | [planning-workflow.md](references/planning-workflow.md)                                                                                 |
| Design doc | planning | — (§4.5/T9) | [document-authoring.md](references/document-authoring.md) |
| Refine                     | planning  | `spur task update --section`                                                              | [planning-workflow.md](references/planning-workflow.md)                                                                                 |
| Batch refine               | planning  | `sp:dev-refine --all` → per-task `refine`                                                    | [dev-operations.md](references/dev-operations.md) § refineall · [planning-workflow.md](references/planning-workflow.md)                 |
| Task selection             | execution | `spur task list`                                                                          | [execution-workflow.md](references/execution-workflow.md)                                                                               |
| Pipeline run               | execution | `spur workflow run` / `spur workflow continue`                                            | [execution-workflow.md](references/execution-workflow.md)                                                                               |
| Implement (dispatch)       | execution | `sp:code-implementation`                                                                  | competency skill — the spine dispatches, does not inline                                                                                |
| Gate / remediate | execution | `spur task gate` + `sp:dev-fixall` | [execution-workflow.md](references/execution-workflow.md) |
| Review (dispatch) | execution | `sp:dev-review` → `sp:code-verification` + `sp:functional-review` + `sp:code-improvement` | competency skills — the spine dispatches, does not inline |
| Decision points | execution | `spur decision status` (+ `show`, `run`) | [decision-points.md](references/decision-points.md) |
| Operation catalog          | execution | `sp:dev-*` operations                                                                     | [dev-operations.md](references/dev-operations.md) (spine dispatch table)                                                                |
| Continue                   | execution | `spur feature update` / `refresh`                                                         | [execution-workflow.md](references/execution-workflow.md)                                                                               |
| Batch run                  | execution | `sp:super-planner` + `spur workflow run`                                                  | [execution-batch.md](references/execution-batch.md)                                                                                     |
| Parallel fan-out           | execution | `sp:parallel-execution` decision framework                                                | [execution-batch.md](references/execution-batch.md)                                                                                     |
| All writes (both halves)   | —         | CLI-gated section editing                                                                 | [cross-cutting.md](references/cross-cutting.md) · [section-batching.md](references/section-batching.md) (one-writer protocol, F92 0593) |

## When to use

Use this skill for:

- **Planning a feature** — a description arrives; produce a feature file with AC and
  decomposed tasks.
- **Product-shaped planning** — prioritize roadmap candidates, choose a strategy profile, or produce
  PRD-shaped guidance without adding a separate PM command surface.
- **Running a task** — pick a task, run it through the pipeline, handle HITL gates.
- **Continuing interrupted work** — resume a paused pipeline run.
- **Batch task creation** — decompose a feature into tasks and land them atomically.

Do **not** use this skill for:

- Looking up task/feature/rule/workflow verbs or conventions — use the `sp:spur-cli` facade
  (one reference per noun).
- Gate-level constraint checking — use `sp:spur-cli` (rule noun).
- Workflow authoring/tuning — use `sp:spur-cli` (workflow noun).
- Documentation maintenance — use `sp:doc-evolve`.

## Behavior

This skill behaves as a **pipeline** operator: it converts intent into CLI-validated
artifacts, gates every write, and drives execution workflows. It owns the full planning→done
lifecycle but delegates every deterministic step to CLI verbs. It does not validate — the
CLI does.

## Gotchas

### Bounded execution and recovery (0777)

- During planning/refinement of corpus-scale work, record an execution budget, persisted-artifact
  paths and requireDiff guidance in the task Design. For classification-only work, declare
  `mutationPolicy: none`; its task/evidence change is the deliverable, not invented source edits.
  Preserve partial artifacts at the budget boundary; resume only against the current task contract.
- Before accepting a child/watcher result, compare its run ID with the dispatched run ID and check
  current trace state through Spur. If using a run log as evidence, require its mtime to be at least
  the dispatch time. A mismatch or stale timestamp is not completion evidence. Do not scrape terminals.
  Bound each watch invocation to `spur workflow trace <run-id> --follow --timeout 600000` — one
  bounded call, no hand-rolled poll loop; a timeout prints one checkpoint line and exits 1 while the
  run continues, so persist the last confirmed identity/state and report the checkpoint before
  continuing. A watcher timeout does not cancel the owned run or authorize launching a replacement.
- Mark superseded scratch with `SUPERSEDED` and a pointer to the authoritative task Design. Never
  let a scratch instruction override the live task, even when its old run is still readable.
- Checker-policy changes require one explicit unsuppressed audit (T10); ordinary corpus commit
  prep checks affected documents and linked evidence (T11), not the corpus. No acceptance snapshots.

1. **Never skip a gate.** A clean `feature check` is the only proof the AC is valid; a
   passing `batch-create` is the only proof the decomposition is well-formed. Skip either and
   you ship corrupted corpus.
2. **One writer per evidence section (F92 0593 R1).** `## Solution` is authored by the
   implement step; `## Review` by the review coordinator (`/sp:dev-review`); `## Testing` by the
   deterministic `spur task record` close in `done` from the verdict artifact (it backfills
   `## Review` only when bare — fallback-only, never an overwrite). During execution, do not hand-edit another stage's
   section.
3. **Resolve task IDs through the CLI.** Read a known WBS with `spur task show <wbs> --json`; it
   returns metadata, full content, and `filePath` across configured task folders. Use `spur task
path <wbs> --json` only when another tool needs the absolute path. Never search `docs/tasks*` or
   guess `--folder`; reuse the first `show` response throughout the run.
4. **Check before every write.** Run `spur task check <wbs> --json` to know what sections
   the task needs at its current status. Guessing produces matrix violations.
5. **AC titles are identity keys.** Renaming a scenario after tasks are created breaks
   traceability edges. If you must rename, update the task's scenario references too.
6. **Batch-create is atomic.** A single schema violation rejects the entire batch. Validate
   locally against `task-batch.schema.json` before invoking the CLI.
7. **Two-halves seam.** The planning and execution halves share this skill today but are
   designed to split cleanly. Keep new logic in one half or the other — never straddle the
   seam with cross-half dependencies.

## Additional Resources

**Every reference file and its step is listed once, in [Step routing](#step-routing) above.** This
section adds per-file content summaries and items with no single step (glossary, config companions).

- Job transfer: [dump/continue](references/dev-operations.md#11a-job-dump).

- [references/glossary.md](references/glossary.md) — sp's own vocabulary: spine, competency, facade,
  corpus, gate, verdict, noun/verb, half, HITL, WBS, section-write contract — canonical term +
  Avoid list. Owns term definitions only; `cross-cutting.md` owns the process rules that use them.
- [references/flag-glossary.md](references/flag-glossary.md) — the shared-flag glossary (one
  canonical entry per flag used by two or more `/sp:dev-*` commands) and the `--next` chain contract.
- [references/gate-checklists.md](references/gate-checklists.md) — checkbox checklists for the
  five gates (feature-check, batch-create, precheck, review, verify).
- [references/section-batching.md](references/section-batching.md) — the evidence-section
  **one-writer protocol** (F92 0593 R1/R2): implement owns `Solution`, the review coordinator owns
  `Review`, the deterministic `spur task record` close owns `Testing`; skills query `spur task sections` /
  `spur task check` instead of static section tables.
- [references/ac-style-guide.md](references/ac-style-guide.md) — BDD scenario authoring:
  R-numbering, the two AC tiers, scenario-title stability, Gherkin template usage.
- [references/feature-link-helper.md](references/feature-link-helper.md) — opt-in,
  strictness-triggered helper to resolve a deferred `feature_id` edge: LLM-judge match against
  existing features (prefer existing; create only as last resort; confirm before apply); single-task
  mode + batch-sweep mode. Invoke only when the operator opts into `--strict` rigor or explicitly
  asks to link a task to a feature — NEVER gate-time, NEVER automatic.

**Competency skills the spine dispatches to** (what each owns beyond the Step-routing row):

- **`sp:code-implementation`** owns `implementation-patterns.md`, `debugging.md`.
- **`sp:code-testing`** owns `unit-testing.md` and the per-stack adapters (`stacks/`).
- **`sp:spec-decomposition`** owns the granularity standard (scenario→task sizing).
- **`sp:functional-review`** owns requirements traceability (R{n} → file:line evidence, per-requirement MET/PARTIAL/UNMET, FunctionalVerdict artifact). Phase 8b gate.
- **`sp:code-improvement`** owns architectural deepening (5 signals: shallow module, tight coupling, wrong seam, weak locality, poor test surface; severity blocker/major/minor/advisory).

- **`sp:test-driven-development`** — the test-first discipline `code-implementation` and `code-testing` compose with.

**Config & companions (no single pipeline step owns these):**

- `plugins/sp/references/roles.md` — the Layer-1 role→tier table (`scribe` / `coder` / `reviewer` /
  `planner`, one per tier); the role vocabulary this spine's operations route under.
- `task-pipeline.yaml` — the execution pipeline definition.
- `idea-pipeline.yaml` — the front-half state machine (absorbed the retired
  planning-pipeline in D5-K; `/sp:dev-plan` routes here, ADR-072).
- `templates/bdd/gherkin.md` — the BDD scenario template.
- `templates/plan.md` and `templates/design.md` — plan and design starting points.

## Platform Notes

### Claude Code

`spur` CLI via the Bash tool. The `sp:dev-*` slash commands are the primary entry points;
invoke the skill directly via `Skill(skill="sp:spur-dev", args="plan <description>")` for
planning, `args="run <wbs>"` for execution, `args="unit <target>"` for test generation,
or `args="refine <wbs>"` for task refinement, or `args="refineall --feature <id> --auto"` for
batch refine under a feature (add `--depth ready` for implement-ready freeze). Use `spur agent run`
for isolated LLM invocations within pipeline steps.

**Argument parsing.** Split `$ARGUMENTS` into target + flags before dispatching. Unknown flags are
not silently dropped: note them in the plan line, or stop (rule imported from `next-router`,
task 0701 R3 — e.g. `--worktree` on `dev-refine` is undeclared, so it must be surfaced, never
discarded).

### Codex / OpenClaw / OpenCode / Antigravity

Run `spur` CLI via the Bash tool; parse `--json` output. Invoke this skill directly for
the workflow logic — the skill is the SSOT; commands and subagents are thin wrappers.
