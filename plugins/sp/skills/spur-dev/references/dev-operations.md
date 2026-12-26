---
name: dev-operations
description: Unified reference for all 17+ dev-* operations — purpose, inputs, backing (skill/CLI/inline), and behavior contract. The single source of truth for what each `/sp:dev-*` command does. (`implement` is covered as a sub-mode of run, #4; `runall` is the batch execution operation, #13; `refineall` is the batch refine operation, #5a.)
see_also:
  - spur-dev
---

# Dev Operations

Every `sp:dev-*` command maps to exactly one **operation** defined here. This is the authoritative
reference: if an operation is not in this file, no command should delegate to it. The operation
table is the index; the per-operation sections below are the detail.

> **MCP tools:** before the first `spur` corpus command below, apply the
> [MCP-first rule](cross-cutting.md#mcp-first-tool-preference-b92-task-1394).

## Two backing patterns

| Pattern   | Meaning                                                                                                                                             | Commands                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `Skill()` | Delegates to a backing skill via `Skill(skill="<skill>", args="<op> $ARGUMENTS")`. The skill owns the procedure; the command is a thin entry point. | implement, unit, review, verify, verifyall, run, refine, refineall, plan, brainstorm, runall, parallel, wrap, wrapall, idea, job-dump, job-resume, job-continue |
| `inline`  | The procedure is defined directly in the command file. No `Skill()` delegation — the command carries its own steps.                                 | changelog, gitmsg, fixall, handover                                                                                         |

The `Skill()` commands back onto six skills: `sp:spur-dev` (planning + execution workflow + batch),
`sp:code-implementation` (single implement step), `sp:code-testing` (unit/coverage work),
`sp:code-verification` (SECUA review + traceability), `sp:parallel-execution` (fan-out / parallel batch),
and `sp:brainstorm` (structured ideation). The `runall` operation (#13) is `sp:spur-dev`'s batch entry — it delegates the driver loop to the
`sp:super-planner` agent (the batch orchestrator) per [execution-batch.md](execution-batch.md).
Parallel task batches are `dev-run --all --schedule parallel|auto` (`dev-parallel` retired 2026-10-10). `dev-brainstorm` carries the two artifact exits — `--task` (one task) and `--feature` (validated
feature with BDD AC; the front-half entry that hands off to `dev-plan`). The 4 `inline` commands
cover git tooling and operational utilities that have no natural skill home — creating a skill for
each would be scope creep for one-liner procedures.

> **`dev-dogfood`** is not in this table. It is a thin `Skill()` wrapper over the **`sp:dogfood-testing`**
> backbone skill (which owns the 4-phase dogfood protocol, the live ledger, and the report template);
> it does not map to a numbered dev-\* operation. See its command file and the backing skill for details.

> **`dev-find --lens issue`** (row 12b above) is a lens, not a separate operation: it is a thin `Skill()`
> wrapper over **`sp:history-anatomy`** for daily/ad-hoc imported-history forensics: fixed twelve-section report,
> baseline comparison, cache branch, independent validation, and atomic publication. It never
> imports history or creates a task. See `plugins/sp/commands/dev-find.md` and
> `plugins/sp/skills/history-anatomy/SKILL.md`.

> **`dev-review-session`** is not in this table. It is a thin `Skill()` wrapper over
> **`sp:session-review`** for an immediate, inline review of the active conversation. Report-only
> is the default; `--fix auto` (alias `--triage`) applies pure-doc / one-to-two-line fixes and files
> remaining actionable findings as implement-ready tasks through the task CLI; `--fix all` fixes
> every actionable finding inline and files none. It launches no workflow or agent and
> imports no history. Use it before the active session ends; use history-anatomy for ended sessions,
> cross-agent windows, trends, or quantitative forensics.

> **`dev-find --lens conflict`** (row 12b above) is a lens, not a separate operation: a thin `Skill()`
> wrapper over **`sp:conflict-finding`** (authority-aware four-pillar semantic audit → optional
> confirmed, owner-routed remediation). Standalone audit — not a spine pipeline stage. Audit mode is read-only;
> `--resolve` opens a proposal/confirmation workflow that routes each approved repair through its
> owner surface (`spur task`/`spur feature`, `sp:doc-evolve`, the Spur dev lifecycle, or the
> Superskill capability lifecycle). See `plugins/sp/commands/dev-find.md` and
> `plugins/sp/skills/conflict-finding/SKILL.md`.

> **`dev-next`** is likewise not a numbered spine operation. It is a thin `Skill()` wrapper over the
> **`sp:next-router`** skill — a status→command _meta-router_ that dispatches into the operations
> above (refine/run/verify/unit/wrap/…) via TABLE A/B/C; it never implements an operation itself.
> See `plugins/sp/skills/next-router/references/routing-table.md` for the routing SSOT.
>
> **Batch consumer (task 0279):** `sp:super-planner` / `/sp:dev-run --all` **consumes** TABLE A STOP rows
> for preflight + one-shot recovery (`spur task preflight`) but keeps
> `task-pipeline.yaml` as the happy path. Do **not** deep-merge batch orchestration into a loop of
> `/sp:dev-next`. Single-task "what's next?" stays `/sp:dev-next`; multi-task execution stays
> `/sp:dev-run --all` → super-planner.

## Operation map

| #   | Operation  | Command             | Backing           | Skill / Verb                                                                       | Arg-hint                                                                                                                                                                                               |
| --- | ---------- | ------------------- | ----------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | unit       | `dev-unit`          | `Skill()`         | `sp:code-testing`                                                                  | `<target> [--coverage <pct>] [--agent <inline\|auto\|name>] [--auto]`                                                                                                                                  |
| 2   | review     | `dev-review`        | `Skill()`         | `sp:code-verification` (`review`) + `sp:functional-review` + `sp:code-improvement` | `[--tasks <selector> \| --feature <id>[,<id>] \| --scope <path>[,<path>]] [--agent <inline\|auto\|name>] [--focus <dims>] [--triage] [--worktree [<name>]] [--auto]`                                                                                              |
| 3   | verify     | `dev-verify`        | `Skill()`         | `sp:code-verification` (`verify`) / `sp:spur-dev` (`verifyall`)                                   | `<wbs> [--all] [--tasks <selector>] [--feature <id>[,<id>]] [--agent <inline\|auto\|name>] [--fix <none\|blockers-first\|all>] [--focus <lens>] [--bdd] [--auto] [--force] [--next] [--json] [--skip-shippable] [--worktree [<name>]]` |
| 4   | run        | `dev-run`           | `Skill()`         | `sp:spur-dev` (`run` / `implement` / `runall`)                                                     | `[<wbs>] [--all] [--tasks <selector>] [--feature <id>[,<id>]] [--mode <full\|implement>] [--schedule <sequential\|parallel\|auto>] [--concurrency <n>] [--keep-going] [--agent <inline\|auto\|name>] [--auto] [--json] [--next] [--wrap] [--wrap-pr] [--continue] [--worktree [<name>]] [--no-summary] [--defer-gate]` |
| 5   | refine     | `dev-refine`        | `Skill()`         | `sp:spur-dev` (`refine` / `refineall`)                                                             | `[<wbs>] [--all] [--feature <id>] [--tasks <selector>] [--focus <mode>] [--description <text>] [--depth <standard\|ready>] [--agent <inline\|auto\|name>] [--auto] [--keep-going] [--status <s>] [--json] [--next] [--worktree [<name>]]` |
| 6   | plan       | `dev-plan`          | `Skill()`         | host executor (`idea-pipeline`) or async workflow                                  | `["<description>"] [--feature <id>] [--parent <feature-id>] [--skip-design] [--agent <inline\|auto\|name>] [--auto]`                                                                   |
| 7   | docs       | _(no thin wrapper)_ | `Skill()`         | `sp:doc-evolve`                                                                    | `"<change description>"`                                                                                                                                                                               |
| 8   | changelog  | `dev-changelog`     | `inline`          | git log + conventional-commit grouping                                             | `[<file>] [--since <ref>] [--until <ref>] [--version <ver>]`                                                                                                                                            |
| 9   | gitmsg     | `dev-gitmsg`        | `inline`          | bounded diff capture → concern grouping → conventional commit                      | `[--commit] [--squash] [--all] [--scope <path>] [--check <cmd>]`                                                                                                           |
| 10  | fixall     | `dev-fixall`        | `inline`          | lint + test fix loop                                                               | `[<validation-command>] [--max-retry <n>] [--scope <path>] [--gate-log <path>] [--findings <anchors>]`                                                                                                 |
| 11  | handover   | `dev-handover`      | `inline`          | structured doc generation                                                          | `"<blocker description>"`                                                                                                                                                                              |
| 11a | job-dump   | `dev-job-dump`      | `Skill()`         | `sp:spur-dev` (`job-dump`) | `--file <path>` |
| 11b | job-resume | `dev-job-resume` (deprecated) | `Skill()`         | `sp:spur-dev` (`job-resume`) | `--file <path>` |
| 11c | job-continue | `dev-job-continue`      | `Skill()`         | `sp:spur-dev` (`job-continue`) | `[--file <path>] [--handoff <path>] [--session <path>] [--agent <inline\|auto\|name>] [--auto]` |
| 12  | brainstorm | `dev-brainstorm`    | `Skill()`         | `sp:brainstorm` (`dev-brainstorm`)                                                 | `<topic> [--depth <basic\|detailed\|comprehensive>] [--options <n>] [--agent <inline\|auto\|name>] [--skip-discovery] [--task [<feature-id>]] [--feature [<parent-id>]] [--next]`          |
| 12a | find-way   | `dev-find --lens way`      | `Skill()`         | `sp:wayfinder` (worktree-isolated)           | `<idea> \| <feature-id> [<wbs>] [--agent <inline\|auto\|name>] [--auto] [--worktree [<name>]] [--wrap]` |
| 12b | find       | `dev-find`          | `Skill()`         | `sp:conflict-finding` / `sp:history-anatomy` / `sp:next-feature` / `sp:wayfinder` by lens | `[--lens <conflict\|issue\|next\|way>] [--tasks <selector>] [--feature <id>] [--scope <path>] [--pillar <source\|tasks\|features\|authority\|all>] [--mode <adaptive\|full>] [--resolve] [--date <YYYY-MM-DD>] [--since <RFC3339>] [--until <RFC3339>] [--recompute] [--output <path>] [--task [<feature-id>]] [--agent <inline\|auto\|name>] [--auto] [--json] [--worktree [<name>]] [--wrap]` |
| 14  | wrap       | `dev-wrap`          | `Skill()`         | `spur workflow run` (wrapup-pipeline; one task, or the `--all` batch set)                          | `[<wbs>] [--all] [--tasks <selector>] [--since <iso>] [--feature <id>[,<id>]] [--status <s>] [--agent <inline\|auto\|name>] [--auto] [--merge] [--dry-run] or --worktree <path> [--dry-run]` |
| 16  | idea       | `dev-idea`          | `Skill()`         | host executor (`idea-pipeline`) or async workflow                                  | `"<idea>" \| --from-file <path> [--skip-design] [--agent <inline\|auto\|name>] [--auto] [--skip-plan] [--skip-run]`                                                                                                                              |
| 17  | refactor   | `dev-refactor`      | `Skill()`         | `refactor-pipeline` (host executor) + `sp:code-refactoring` work items | `[<description>] [--scope <path>] [--focus <api\|architect\|tests\|ui\|auto>] [--fix <none\|blockers-first\|all>] [--check <cmd>] [--agent <inline\|auto\|name>] [--auto]`                                                                                          |

## Skill-backed operations

These delegate to a backing skill via `Skill()`. The command file is a thin wrapper; the skill
owns the full procedure. The command's `## Implementation` section contains the `Skill()` call and
must not be changed without updating the backing skill.

> **`--agent <inline|auto|name>` SSOT:** the full value-semantics contract (one rule, value table,
> objective triggers, executor precedence chain, `implementAgent` override) lives in
> [cross-cutting.md](cross-cutting.md#inline-default-execution-surface).
> Every `Skill()` operation below accepts the selector; `inline` runs in-session, `auto`
> tier-resolves a subprocess executor, a name pins that executor, and named escalation triggers
> override inline. This note is the single statement of that contract; per-operation entries do
> not restate it.

### 1. unit

- **Purpose:** Extend or generate tests for a task or file until the coverage target is met with a fully passing suite.
- **Inputs:** `<target>` (required — WBS, task file, source file, or glob). `--coverage <pct>` overrides the default target. Execution defaults to inline (in-session); `--agent <inline|auto|name>` selector accepted (see [SSOT](cross-cutting.md#inline-default-execution-surface)).
- **Backing:** `sp:code-testing` competency skill.
- **Behavior:** Detect the project stack → read the implementation → identify untested paths → write targeted tests → measure coverage → iterate until the per-file line/function target (≥90%) is met. The language-agnostic procedure (two workflows, gap categorization, coverage-vs-quality, escalation) and the per-stack adapters are the SSOT in **`sp:code-testing`** (`references/unit-testing.md` + `references/stacks/`). The spine dispatches here; it does not inline the procedure.
- **Delegation:** `Skill(skill="sp:code-testing", args="$ARGUMENTS")`

### 2. review

- **Purpose:** Multi-dimensional code review of a task, a task set, or paths — (1) functional requirements traceability (per task target), (2) SECUA framework (Security, Efficiency, Correctness, Usability, Architecture), (3) architecture depth.
- **Modes:**
  - **Task-set mode (`--tasks <selector>` / `--feature <id>[,<id>]`)**: resolves the set once with the batch selector grammar ([execution-batch.md § Step 1](execution-batch.md#step-1--selector-resolution-r1)) — comma WBS list or `feature:<id>` (the `--feature` comma list is union sugar); status pseudo-lists and `ready` are rejected for review. One WBS-mode review per implemented task, each writing its own merged `## Review` (F92 0593 R1); tasks in `backlog`/`todo`/`blocked` are reported NOT-STARTED and skipped (§ 3a vocabulary); a per-task failure does not stop the remaining tasks; the run ends with a combined summary table (WBS, verdict, P1/P2 counts).
  - **WBS mode (`<wbs>`, the per-task recipe)**: Runs functional requirements traceability (`sp:functional-review`), SECUA framework (`sp:code-verification`), and architectural depth (`sp:code-improvement`). The three skills return review fragments; the coordinator writes the combined `## Review` (F92 0593 R1).
  - **Path mode (`<path>`, the per-path recipe)**: Runs advisory SECUA framework (`sp:code-verification`) and architectural depth (`sp:code-improvement`). Performs no task mutation.
  - **Path-set mode (`--scope <path>[,<path>]`)**: paths must exist (exit 2 otherwise), are normalized, duplicates dropped and nested paths collapse to the ancestor (`--scope apps,apps/cli` → `apps`); one advisory sub-review per surviving path (Step 3p path scope, eligible for native-subagent dispatch per [dispatch-surface.md](../../parallel-execution/references/dispatch-surface.md)); the coordinator merges the sub-reviews, runs one cross-path architecture pass (`sp:code-improvement` over the inter-path imports), and emits one merged advisory report. No task mutation.
- **Inputs:** exactly one of `--tasks <selector>`, `--feature <id>[,<id>]`, or `--scope <path>[,<path>]` (deprecated positional alias, below) — more than one exits 2 naming the conflict; none exits 2 with usage (no implicit `cwd` target). Review executes inline (in-session) by default. `--agent <inline|auto|name>` selector accepted (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--focus <dims>` narrows the review dimensions — vocabulary SSOT: [code-verification/SKILL.md](../../code-verification/SKILL.md) review mode (`functional` → `sp:functional-review`; `architecture` → `sp:code-improvement` + SECUA-A; S/E/C/U → `sp:code-verification`). `--auto` skips objective HITL confirmations (the pipeline's review stage passes it). `--triage` opts into bounded remediation after the report (below). `--worktree [<name>]` isolates the triage writes (below; requires `--triage`). Note: the positional `<wbs\|path>` is a **deprecated alias** for one release — a `^\d{4}$` token with a resolvable task → `--tasks`; an existing path → `--scope`; otherwise exit 2, with a deprecation warning naming the replacement. `--fix` is **deprecated** (accepted no-op with warning; route remediation to `--triage` or `/sp:dev-verify --fix`); `--next` is **removed** (route progression to `/sp:dev-next`). The task pipeline's review stage never passes `--triage` or `--worktree`.
- **Triage (`--triage`):** runs inline in the invoking session after the merged report — never inside `sp:super-reviewer` or the review skills, which stay report-only. With `--agent <name>`, only the review is delegated; triage still runs inline on the returned findings. Never fix straight from the raw findings list:
  1. **Bucket every finding exactly once.** **Direct fix** — local, low-risk, obvious root cause: no design choice, no public-surface / schema / dependency change, not a shared write path, verifiable by a targeted check (docs, a guard, a missing throw, a wrong path helper, a stale comment). **Task** — real and actionable but needs design, crosses modules, touches a public surface, or is not verifiable locally; skip it when an existing task already owns it (cite that WBS). **Note** — pre-existing, environmental, or ownerless; report only.
  2. **Apply direct fixes** — smallest surgical diff in project style, then re-verify each with its targeted check (focused test, lint, or the exact command that exhibited the defect). A fix that grows beyond the bar or fails its check moves to the Task bucket with what was learned; do not leave it half-applied.
  3. **File the Task bucket as one or more tasks**, one per cohesive unit of work that one agent can implement and verify in one run — split unrelated fixes, merge findings that share a root cause or file set. File under the existing non-terminal feature that owns the affected surface (a `done` owner blocks `todo` promotion with `L4.feature-terminal` — reopen it with `spur feature update <id> active` when its goal still covers the work); if none fits, create a child feature under the closest existing parent — never a new root feature. Write through the CLI-gated corpus surface only (`spur task create --feature <id> --skip-ready`, then `spur task update <wbs> --section <s> --from-file`). Each task must meet the implement-ready bar ([§ 5. refine](#5-refine), `--depth ready`) so it cannot drift: per finding the evidence (`file:line`), the defect (a root cause not reproduced in this session is written as a labeled hypothesis with its confirming repro, never as the fix premise), the chosen fix direction with rejected alternatives, file targets, AC, and out-of-scope; promote `backlog → todo` only when `spur task check <wbs> --json` is clean. Name what the direct fixes already resolved in each task's Background.
  4. **Gate and report.** Run the project gate once after the direct fixes. Report a Triage section: each applied fix (path + one-line what + verification), each filed task (WBS + feature + scope), and the Notes. Never commit or create a branch outside `--worktree`.
- **Worktree (`--worktree [<name>]`):** omitted → all writes land in the current working tree on the current branch; no branch creation, checkout, or commit (the operator commits). Given → the [execution-batch.md § Worktree isolation](execution-batch.md#worktree-isolation---worktree-name) lifecycle as a run of one: marker `command` = `dev-review`, `selector` = the full normalized target list, derived branch/directory slug = `sp/review-<first>-and-<N>-<short-id>` for a multi-target run (N = target count) or `sp/review-<slug>-<short-id>` for a single target (the WBS or the path's basename). Admission is "every target resolves" (each a known WBS or an existing path) — no `quickReadiness` task-set check. Review and triage both run in the tree; WT-3b commits the fixes and filed tasks, bucketed across all targets once (identical `file:line` findings deduped). The WT-4 success condition reads as "every direct fix passed its check and the project gate is green"; a failed check or gate takes the WT-5 retention path. Rejected without `--triage` (WT-7) — to review another worktree read-only, pass a path inside it.
- **Backing:** `sp:functional-review`, `sp:code-verification` (review mode), `sp:code-improvement`.
- **Behavior:** WBS mode runs functional traceability + SECUA + architecture depth, ranking findings P1–P4, and hands the merged report to the review coordinator, which writes `## Review`. Component skills never write `## Review` in coordinated mode. Path mode runs advisory SECUA + architecture depth with no task mutation.
- **Delegation:** WBS mode: `sp:functional-review` + `sp:code-verification` (review) + `sp:code-improvement`; Path mode: `sp:code-verification` (review) + `sp:code-improvement`.

### 3. verify

- **Purpose:** Requirements traceability — verify a task's implementation against its acceptance criteria, producing a PASS/PARTIAL/FAIL verdict with per-requirement evidence. Optionally (with `--fix all`) evaluate **feature shippable readiness**.
- **Inputs:** `<wbs>` (required). Verify executes inline (in-session) by default. `--agent <inline|auto|name>` selector accepted (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--fix`, `--focus`, `--bdd`, `--auto`, `--force` modulate the verify pass. `--next` (terminal chain link): on the **post-`--fix`** PASS verdict, transition `testing → done` through the FSM (target-aware `--as done` guard honored). On PARTIAL/FAIL or guard failure, stop as review-pending. **`--skip-shippable`** (alias `--skip-shipable`): disable the shippable gate that otherwise runs under `--fix all` when the task has a `feature_id`.
- **Backing:** `sp:code-verification` skill, `verify` mode — driving `verify-pipeline.yaml` (`verify` operation on the host executor for omit/inline, subprocess for `auto`/named; vars: `wbs`, `fixPolicy`, `focus`, `bdd`, `force`, `next`, `skipShippable`, `shipMode=single`, `featureId`, `agent`, `profile`, `spurBin`). The graph owns gate, review, certification, bounded repair caps, truthful record and strict ship; the skill supplies the semantic review and repair work items.
- **Behavior:** Status guard → change-scope detection → requirements traceability → SECUA review → verdict aggregation → findings write-back → verdict-artifact emission → optional `--fix` pass → **shippable readiness** (when active). The per-task verdict gates the pipeline's `done` transition. With `--next`: the (post-`--fix`) PASS verdict → transition to `done` (FSM guard honored); PARTIAL/FAIL → stop and surface verdict. Shippable FAIL does not rewrite the task verdict line but must be printed; feature is not “ready.”
- **Shippable readiness (default on with `--fix all`):** After the task verdict, if `--fix all` and the task has `feature_id` and not `--skip-shippable`, run `spur feature check <id> --as done --strict --json` + linked-task completeness. Failed/missing completion receipts or required dogfood evidence also block shipping. Emit `Shippable: PASS|FAIL|N/A`. FAIL when feature AC scenarios are orphaned/unverified or any linked task is not `done`/`cancelled`. SSOT procedure: `sp:code-verification` Step 13.
- **Delegation:** `Skill(skill="sp:code-verification", args="verify $ARGUMENTS")`

### 3a. verifyall

- **Purpose:** Batch verification of a set of tasks (or all tasks under a feature) against their requirements and AC. Produces per-task verdicts + a summary report with aggregate statistics (counts, table, overall batch verdict). With `--fix all`, also evaluates **feature shippable readiness** once for the set.
- **Inputs:** `--tasks <selector>` (required unless `--feature`). `--feature <id>[,<id>]` (convenience for `--tasks feature:<id>[,<id>]`). Shared verify flags from `dev-verify` (`--agent <inline|auto|name>`, `--fix`, `--focus`, `--bdd`, `--auto`, `--force`, **`--skip-shippable`**). `--next` (per-task lifecycle chaining: on a PASS verdict transition `testing → done` through the FSM with the target-aware `--as done` guard honored; PARTIAL/FAIL does not transition; transitions run **before** the shippable gate so `spur feature check` sees final statuses). `--json` for machine-readable summary report.
- **Backing:** `sp:spur-dev` skill, `verifyall` operation (resolves the set using the shared selector grammar, dispatches per-task verify via `sp:code-verification` verify mode, writes per-task artifacts, aggregates and emits the batch summary report, then optional shippable gate). Each per-WBS leg runs `verify-pipeline.yaml` with `shipMode=batch-deferred`; the coordinator owns the once-after-all strict check per explicitly selected feature and the `spur task verifyall-aggregate --from-file … --json` rollup.
- **Behavior:** Resolve + freeze the set (supports `--feature` sugar). For each task: apply status guard, requirements traceability + AC + SECUA review, emit the verdict artifact (per-task fix pass under `--fix`). `## Testing` is written by the deterministic `spur task record` close from the artifact (F92 0593 R1). After the batch: **shippable gate once** when active (see below). Emit a structured summary report (markdown or `--json`). Per-task behavior matches single `dev-verify` (except shippable is batch-once). **Batch verdict rollup is deterministic** — computed by `spur task verifyall-aggregate --from-file <batch-input.json> --json` (a tested service module, not agent discretion). **Per-task outcome grammar:** `PASS` / `PARTIAL` / `FAIL` for implemented tasks; `NOT-STARTED` for tasks that have not entered implementation (status `backlog`/`todo`/`blocked` — reachable only via `--force`). **Rollup rule:** all-NOT-STARTED → `UNKNOWN`; any `FAIL` → `FAIL`; any `PARTIAL` or `UNKNOWN` → `PARTIAL`; all `PASS` → `PASS`. Outside completion mode, NOT-STARTED rows are _excluded_ from the FAIL/PARTIAL rollup (they cannot manufacture a batch failure) but are _reported explicitly_ in the summary ("N NOT-STARTED, excluded from rollup"). This closes the 0341 dogfood gap where a healthy feature with 5 PASS + 2 unstarted tasks read as FAIL. **Shippable FAIL:** treat the batch as not clean — force rollup to at least **PARTIAL** and set `"shippable": false` under `--json` even if every task outcome is PASS.
- **Completion mode:** only the explicit `--force --focus all --fix all --next` combination
  runs implementation for selected ready-but-unstarted tasks. Freeze the selected WBS once and
  order them through `spur task batch-plan order --tasks <file> --concurrency 1` using their declared
  dependencies. Follow the single-task completion admission in code-verification Step 2 for each
  `todo` task; re-read actual status after each leg. Do not dispatch blocked dependencies or
  unready specs. Continue independent eligible legs even after a residual failure. Keep the original
  verify flags, use `shipMode=batch-deferred` for the subsequent standalone verify, and consume
  each run's actual terminal result. In this mode an unfinished selected task is PARTIAL (or FAIL
  if implementation failed), never excluded as NOT-STARTED. A workflow failed result with a
  canonical PASS is at least PARTIAL in the batch outcome. Preserve the canonical task artifact.
  Apply the bounded fix policy to actionable findings within scope, rerun affected task
  verification after repair, and only then run the final feature check. Do not stop with
  outstanding actionable repairs merely because a preliminary verdict was emitted.
- **Shippable readiness (default on with `--fix all`):** Active when `--fix all` and feature context exists (`--feature` or unique shared `feature_id`) and not `--skip-shippable`. Procedure: `sp:code-verification` Step 13 once per explicitly selected feature (or unique inferred feature) after all per-task legs and the integrated acceptance review, including guarded `spur feature advance <id> --to done --json` when `--next` and the final batch and strict gate both PASS. Require observed `status: done`; a refused advance is a shippability failure. Without `--fix all`, do not run the hard gate (optional note: use `--fix all` for ship evaluation). Order every non-corpus write (fix-pass edits, residual closures, design/config rows) before the one `spur feature check <id> --verify` pass — any code/config write after it forces a rerun (Step 13 "Writes first").
- **Cache discipline (batch):** freeze the `spur task list --feature <id>[,<id>] --json` (or selector) capture once at resolve; reuse that snapshot for every per-task verify leg. Do not re-list the set mid-batch. Re-read a task body only when that task's sections changed (e.g. after a `--fix` write). Prefer re-reading only cited `file:line` anchors over re-tokenizing full Solution sections when prior Testing is already present.
- **Dogfood / mutation composition:** prefer step-split when dogfooding verifyall with `--fix all` and/or `--next` — first observe-only verifyall, then a separate fix pass, then `--next` only if status transitions are still needed. See `sp:dogfood-testing` §step-splitting.
- **Delegation:** `Skill(skill="sp:spur-dev", args="verifyall $ARGUMENTS")`

### 4. run

- **Purpose:** Run a task through the execution pipeline (full) or execute a single pipeline step (implement).
- **Inputs:** `<wbs>` (required). `--mode <full|implement>` selects the execution mode. `implement` invokes `sp:code-implementation` inline by default. Interactive `full` resolves the selector uniformly (task 0687): omit ≡ explicit `--agent inline`; full mode runs `task-pipeline.yaml` on the host executor (`spur workflow run … executor=host` → work item → `spur workflow continue`) — host-controlled and non-subprocess, with 0508 eligibility applying to the resolved-inline selector (eligible `agent.run` stages dispatch once to a native subagent, host fallback)). `--agent auto`, a name, or headless invocation launches the workflow subprocess. `--agent <inline|auto|name>` selects the execution surface (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--auto` skips the HITL approve gate / confirmations and propagates down the `--next` chain. `--next` controls chaining only and never changes the mode; a pipeline implement stage must invoke `/sp:dev-run <wbs> --mode implement`. On implement success with `--next`, transition `todo → wip → testing` through the FSM (guards honored — no `--no-lifecycle`) + chain to `/sp:dev-verify <wbs> --auto --next`. On a guard failure, stop as review-pending. **Partial-deliverable rule:** if the task ships only part of its requirements (e.g. an R1/R2 split with the rest in a follow-up task), the `## Solution` section must state that explicitly and the verify verdict will record the scope. `--worktree [<name>]` runs the full pipeline inside an isolated worktree (create or reuse; FF-merge on success, retain on failure) — the batch lifecycle in [execution-batch.md § Worktree isolation](execution-batch.md#worktree-isolation---worktree-name) applied to a batch of one; rejected with `--mode implement`. `--no-summary` skips the [execution summary](#execution-summary) printed after a full-mode run. `--wrap` hands off to `/sp:dev-wrap <wbs>` after the main step; the `--agent` selector is preserved into that handoff when supplied (omission remains omission), and the wrap hop reports its own trigger-3 subprocess override per the wrap contract. `--wrap-pr` runs the wrap hop on `$BRANCH`, commits close-out writes, pushes the branch to `origin`, and opens a Pull Request targeting `$BASE_REF` via `gh pr create` (`WT-PR`); mutually exclusive with `--wrap`.
- **Backing:** `sp:spur-dev` skill — `run` operation for the full pipeline (the spine drives it); `sp:code-implementation` competency skill for the implement step (the spine dispatches to it).
- **Modes:**
  - **`full`** (default): Drive the full pipeline — precheck → implement → gate ⇄ remediate → review → done, with the repair, stop and approval routes taken from decision rows ([decision-points.md](decision-points.md)). Interactive omit/inline runs `spur workflow run task-pipeline.yaml --vars '{"wbs":"<wbs>","executor":"host"}'` and performs each returned work item (eligible stages may use a native subagent); explicit/headless executor selection runs the same definition without the `executor` var (with `profile: auto` when `--auto`). Both monitor/surface HITL and preserve the YAML gates. `--next` never changes this mode.
  - **`implement`** (explicit `--mode implement` only): Execute only the implement step. Read the task's `## Requirements` / `## Design` / `## Plan`, write the code that satisfies them, author the `## Solution` change-map section (file:line + what/why per changed file) via `spur task update <wbs> --section Solution --from-file`. This is the implement step the pipeline calls — it is NOT the pipeline driver. With `--next`: on success, transition `todo → wip → testing` through the FSM (guards honored — no `--no-lifecycle`) + chain to `/sp:dev-verify <wbs> --auto --next`; on a guard failure, stop as review-pending. **Partial-deliverable rule:** if the task ships only part of its requirements (e.g. an R1/R2 split with the rest in a follow-up task), the `## Solution` and `## Review` sections MUST carry a `⚠️ PARTIAL` marker naming the deferred part and the follow-up WBS — see `plugins/sp/commands/dev-run.md` → "Section ownership".
- **Delegation:** `Skill(skill="sp:spur-dev", args="run $ARGUMENTS")` for both full-mode paths (the `executor` var picks host session vs child process); `Skill(skill="sp:code-implementation", args="$ARGUMENTS")` for implement mode.

#### Execution summary

Produced by the run's own terminal close (1146 R1, restored by 1448), not by a trailing step: when
`spur workflow run` or `spur workflow continue` reaches a terminal status it writes
`.spur/run/<runId>-summary.md` + `.json` and reports `summaryFile` in its `--json` result (a paused run writes
none; a summary failure omits the key and never changes the exit code). The driver's only job is to print that
file's contents (resolved against the run's project or worktree) under an `### Execution summary` heading.
`--no-summary` is a driver display toggle: it skips that print, never the file. Skipping the file is the workflow CLI's
own `spur workflow run|continue --no-summary`.

`/sp:dev-run --all` shows one summary per run — each produced by that run's own close, so each window is its own
`runs.started_at` → close time and no block reuses a batch-wide window — plus one batch roll-up:

```
spur workflow summary --rollup <runId>-summary.json --rollup <runId2>-summary.json
```

which renders one row per run (that run's own Total) and a bold total of the sums; when run windows overlap it
also states the wall span from the first start to the last end.

Columns: Stage | Status | Time | Wait | Tool calls | Token (total / non-cached) — total counts every input
class plus output; non-cached drops cache reads. The actor split under the table partitions the same window —
operator wait (with its longest single wait), model, shell, subagent, other tools and idle — and those rows sum
exactly to the window; gate time is shown as an informational `of which gate` row sourced only from this run's
check receipt (`receipt.runId === runId`), otherwise `n/a (<reason>)`. Any value with no source renders
`n/a (<reason>)`, never 0. The summary is reporting only: a failure prints
`Execution summary: n/a (<reason>)` and never changes the run's outcome. Not printed for `--mode implement`
(no workflow run).

### 5. refine

- **Purpose:** Refine a task's requirements via structured Q&A — clarify scope, elicit missing details, tighten acceptance criteria before execution. Optional **implement-ready** depth freezes Design/Requirements/Plan so another agent can implement without inventing design, and is also the path for **evaluating and correcting an existing task** — a review-triage filing, a stale backlog capture, or any task whose claims and proposed fixes may no longer hold.
- **Inputs:** `<wbs>` (required). `--focus <mode>` narrows the gap analysis (values below). `--description <text>` injects operator framing into the Q&A/synthesis. `--depth <standard|ready>` (default **`standard`**) sets the depth bar — see [flag-glossary.md](flag-glossary.md#flag-depth). Execution defaults to inline (in-session); `--agent <inline|auto|name>` selector accepted (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--auto` skips interactive Q&A (synthesis only) and propagates down the `--next` chain. `--next`: advance to the next step — transition `backlog → todo` through the FSM **idempotently** (only when `status == backlog`; a task already at `todo` or past it skips the transition and chains anyway — `status >= todo` ⇒ already advanced) and invoke `/sp:dev-run <wbs> --mode implement --auto --next`. On a guard/refine failure, stop as review-pending.
- **Status scope:** refine targets `backlog`/`todo` tasks (the same rule `spur task preflight` applies to refineall). A task at `wip` or later has an implementation built on its current spec. Refine it only on an explicit operator request, never under `--auto` alone, and never move its status backwards.
- **`--focus` values** (hint bundles for the gap analysis/Q&A; default `all`):

  | Value | Domain hints | When |
  | --- | --- | --- |
  | `all` | purpose, scope, constraints, dependencies, acceptance criteria, users, timeline | Complete refinement |
  | `requirements` | purpose, scope, acceptance criteria | Standard refinement |
  | `background` | purpose, scope | Thin tasks needing context |
  | `constraints` | constraints, dependencies, timeline | Technical depth |
  | `acceptance` | acceptance criteria, users | Verification focus |
  | `quick` | scope, acceptance criteria | Fast pass |

  Focus narrows what `--depth standard` looks at. Under `--depth ready` the full checklist still runs, and focus only orders the work.
- **Backing:** `sp:spur-dev` skill, `refine` operation. Q&A clarifications are presented as decision briefs per [decision-brief.md](decision-brief.md).
- **Behavior:** Read the task → (ready depth) audit the existing content against the current tree → elicit missing or wrong Background/Requirements/AC/Design/Plan through targeted Q&A (or auto-synthesis) → write each via `spur task update <wbs> --section <name> --from-file`. Done just-in-time, per task, immediately before execution. With `--next`: on success, transition status (idempotently — see Inputs) + chain to dev-run; on failure, stop and surface error.
- **Pre-synthesis skip gate (under `--auto` + `--depth standard` only):** Before invoking synthesis, run `spur task check <wbs> --json`. Filter the findings to the **refine target sections** only:
  `{Background, Requirements, Acceptance Criteria, Design, Plan}`.
  These are the anti-drift surfaces: constraints + planning that cheaper implementers must follow.
  **Solution is not a refine target** (as-built change-map owned by implement). If there are no L3
  findings for any of those sections (regardless of whether the _overall_ exit code is 0 — other
  sections may have findings), emit a structured SKIP result instead of synthesizing:

  ```
  SKIP — sections already meet L3: sections-considered=[Background, Requirements, Acceptance Criteria, Design, Plan], reason="no L3 findings for target sections" (N L4 advisory: <labels>)
  ```

  The `(N L4 advisory: <labels>)` suffix is emitted whenever `spur task check` returned ≥1 L4
  finding — list each L4 finding's one-line label, comma-separated. Omit the suffix when there
  are zero L4 findings. L4 advisories do not block the SKIP; the suffix is informational only.
  Under `--json`/machine consumption, emit the same decision as a structured object so a downstream
  (observe-only) driver need not re-run `spur task check` to reconstruct it:

  ```json
  {
    "result": "SKIP",
    "sections-considered": [
      "Background",
      "Requirements",
      "Acceptance Criteria",
      "Design",
      "Plan"
    ],
    "reason": "no L3 findings for target sections",
    "depth": "standard",
    "l4Advisories": [{ "message": "Missing feature_id — ..." }]
  }
  ```

  Synthesis is only invoked when a real L3 gap exists in a target section. The SKIP result is the normal outcome for a well-specified task under `--auto` + `standard`; it is not a failure.
  **Scope:** only L3 findings whose `section` ∈ {Background, Requirements, Acceptance Criteria, Design, Plan} count toward the SKIP gate. L3 findings on other sections (e.g. `### Review`, `### Solution`) do not block the SKIP — refine does not own those sections.
  **Variant note:** for templates that omit Design or AC (e.g. `review`, `meta`, `issue`), only apply the target sections that the section-matrix allows at the current status (`spur task check` `requiredSections` / optional list).

- **`--depth ready` (implement-ready — never L3-SKIP alone):** When `--depth ready` is set, **do not**
  apply the L3-only SKIP gate above, even under `--auto`. Instead evaluate the **implement-ready
  checklist** against target sections (read codebases, ADRs, dependent WBS, dogfood evidence as
  needed). If any item fails, synthesize and rewrite via CLI-gated section updates until all pass
  (or surface a blocked Q&A with a concrete question). Outcome vocabulary: `refined` (wrote) |
  `ready` (checklist already met, no write — optional alias of refined with zero writes) |
  `cancelled` (issue triage found no valid issue — see `premises`) | `failed`.
  Prefer reporting `refined` when any section changed; if checklist already fully met, emit:

  ```
  SKIP — sections already meet implement-ready checklist: depth=ready, sections-considered=[…]
  ```

  **Implement-ready checklist (all must hold for allowed target sections).** Each item's `id` is
  the `READY_CHECKLIST_IDS` value (`packages/app/src/services/task-readiness.ts`) that the
  create-time ready preparation and the idea-pipeline ready-prepare stage also use:
  1. **`requirements`** — R-items are observable outcomes; explicit out-of-scope / non-goals; no
     ambiguous “wire it up” without a named seam or file area.
  2. **`design`** — WHAT / WHY / WHERE; **frozen names** (types, flags, vars, paths) **or** explicit
     “no new API”; precedence / algorithm when behavior is non-obvious; **anti-patterns** (what not
     to implement); primary file/package targets; handoff to dependent tasks (WBS) if any.
  3. **`plan`** — ordered checklist mappable to R-items; test/verification intent called out.
  4. **`ac`** — every scenario uses an [ac-style-guide.md](ac-style-guide.md) task-side form
     (`- [ ] AC<n> — <title>` or `Scenario: AC<n> — <title>`, with `(req: R<n>)`). `spur task check`
     parses only checkbox and `Scenario:` lines, so any other shape (a plain `- AC1 —` bullet, a bold
     heading) silently escapes its AC checks. When `feature_id` is set, each AC
     title matches a feature scenario title, unless the task is deliberately `ac_altitude:
     task-local`. Given/When/Then stays executable as a verify lens.
  5. **`decisions`** — Q&A open decisions closed or explicitly deferred with owner; links to ADR /
     feature / upstream tasks present when the design depends on them.
  6. **`dependencies`** — if `dependencies[]` exist, Design states what this task assumes from deps
     and what it must leave for dependents (no silent re-ownership of upstream contracts). A
     dependency the Design relies on but `dependencies[]` lacks is added with `spur task deps`.
  7. **`premises`** — every factual claim in Background, Requirements, Design and Plan is checked
     against the **current tree** (read the file, run the query, grep the corpus), not only the gaps.
     This is the **audit pass**; it matters most for a task written earlier or by another agent
     (review-triage filings, stale backlog). Lenses:
     - **Facts** — statuses, `file:line` references, type/field/flag names, counts, "already fixed"
       or "not yet implemented" claims.
     - **Sources** — a cited run, artifact, session or doc exists and says what the task claims. If
       it is gone, say so and restate the claim from code.
     - **Fix soundness** — each proposed fix holds for every caller and mode of the seam it touches,
       does not break a currently valid path, and reuses an existing mechanism before adding one.
     - **Test observability** — each AC names a test layer (and file) that can actually observe the
       behavior. A test that mocks the collaborator carrying the behavior cannot.
     - **Environment** — installed dependency versions match the lockfile and generated artifacts
       are current. If not, the Plan gets a step-0 precondition.
     - **Concurrency** — active worktree lanes or `wip` tasks touching the same files (`spur task list --status wip --json`) are recorded in References/Design.
     - **Scope** — the work is not already done, and not owned by another task.

     **Issue triage.** When the task bundles several issues (findings, defects, R-items with their
     proposed fixes), judge each one separately as `valid` (reproduced or confirmed in the current
     tree), `already-fixed`, `owned-elsewhere` (name the WBS) or `invalid` (premise false). An issue
     that is not `valid` is removed **with everything that exists only for it**: its Background
     paragraph, R-items, Design/Solution notes, Plan steps and ACs. Renumber nothing that other
     tasks or feature scenarios cite; leave a gap instead. Each removal is one correction-record
     line. When **no** issue stays valid, do not rewrite the task. Record the triage in the
     correction block, then `spur task update <wbs> cancelled --json`, and report outcome
     `cancelled`. Cancelling is not demotion; it is valid only within the backlog/todo status scope
     above.

     Contradictions are corrected in **this** refine (rewrite the claim, or re-point the design at
     ground truth), never deferred to the implementer. `--depth ready` exists so a downstream agent
     does not re-derive the analysis; a frozen design built on a false premise is the worst
     available outcome.

  **Correction record.** When the audit changes a claim, append a dated block to Background —
  `**Refine corrections (<YYYY-MM-DD>)**`, one line per correction: claim → verified reality →
  resolution. Never delete an earlier block, so the next reader sees what changed and why. Scope
  decisions made along the way also go into Q&A as closed decisions.

  **Ready finalization.** Once every item holds:
  1. Run `spur task check <wbs> --as todo --json`. Any error means the task is not ready. Fix it,
     or report `failed`.
  2. Fill metadata that is still unset: `spur task update <wbs> --priority <P0–P3>` and
     `--estimate-hours <n>` (both `--json`). Never overwrite a value the operator set. The one
     exception is a triage that dropped issues: re-estimate the remaining scope and record
     old → new in the correction block. The CLI cannot rename a task. When a drop leaves the title
     naming removed scope, record that in the correction block as well.
  3. Promote `backlog → todo` idempotently with `spur task update <wbs> todo --json`, the same FSM
     transition `--next` uses. Create-time ready preparation skips its own promotion when the task
     is already `todo`, and next-router stops routing the task back to refine. Without `--next`,
     refine does not chain into run.
  4. Report the checklist as rows `{id, pass, evidence}`, one per id, in the markdown result and in
     the `--json` object, alongside the corrections count and status before → after.

  A decision refine cannot close under `--auto` makes the outcome `failed`. Report the concrete
  question, and leave the task at `backlog`.

  Ready depth is the canonical path for three jobs: the ready competency behind `spur task create`
  (its recovery command), evaluating and correcting an existing task, and freezing multi-package or
  multi-agent handoffs. It is not for every small task. Default remains `standard`.

- **SKIP short-circuits synthesis, not `--next`.** A SKIP means no synthesis was needed — it does **not** cancel the `--next` chain. Under `--auto --next`, a SKIP still flows into the (idempotent) status transition and the chained `/sp:dev-run --mode implement`. "`refine --auto --next` on a well-specified task" is therefore effectively "run the implement→verify chain"; an operator who wanted refinement only should drop `--next`.
- **Delegation:** `Skill(skill="sp:spur-dev", args="refine $ARGUMENTS")`

### 5a. refineall

- **Purpose:** Batch-refine a set of tasks (or all refine-eligible tasks under a feature) — resolve a set, topo-sort by dependencies, run per-task `refine`, emit a summary report. Planning-half counterpart of `verifyall` / `runall` for the just-in-time spec-completion gate. With `--depth ready`, batch **implement-ready** freeze before multi-agent implement or runall.
- **Inputs:**
  - `--feature <id>` **or** `--tasks <selector>` (required — at least one). The command routes `--feature <id>` to batch refine with or without `--all`; named WBS selectors require explicit `--all` when no feature is supplied. `--feature` is sugar for `--tasks feature:<id>` (shared selector grammar: explicit WBS list, `feature:<id>`, `ready`, status pseudo-list — [execution-batch.md](execution-batch.md) Step 1). If both are present, `--tasks` wins (one-line note in the report).
  - Shared refine flags (passed through to each per-task refine): `--focus <mode>`, `--description <text>`, `--depth <standard|ready>`, `--agent <inline|auto|name>`, `--auto`.
  - Batch-only flags: `--keep-going` (continue independents after a failure; default halt), `--status <s>` (filter resolved membership; default **`backlog` + `todo`** — planning-side fill candidates. The filter is applied in-agent against the frozen set; `spur task list --status` takes exactly one canonical status per call (see `execution-batch.md` Step 1).), `--json` (machine-readable batch report).
- **Backing:** `sp:spur-dev` skill, `refineall` operation (orchestrates; per-task body is the single-task `refine` operation — never a second refine implementation).
- **Behavior:**
  1. Resolve + **freeze** the set at kickoff (never re-query membership mid-batch).
  2. Apply `--status` filter (default `backlog` + `todo`; applied in-agent against the frozen set; `spur task list --status` takes exactly one canonical status per call — see `execution-batch.md` Step 1). Tasks already `done`/`cancelled`/`testing` are excluded unless the operator widens `--status`. Report each exclusion with reason.
  3. Topo-sort by `dependencies[]` (Kahn, WBS-ascending tie-break). Cycle → abort entire batch before any refine. For refinement, an unfinished prerequisite is an implementation readiness condition. Audit and refine every eligible specification against available sources; record the prerequisite and the exact premise that must be rechecked after it lands. Block a specification only when missing prerequisite evidence prevents meaningful refinement. Execution batches still block unmet prerequisites.
  4. For each WBS in order: invoke single-task refine with shared flags **including `--depth`**. Under `--auto` + **`--depth standard`** (default), the per-task **L3 pre-synthesis SKIP gate** still applies. Under **`--depth ready`**, each task runs the implement-ready checklist (no L3-only SKIP). That includes the premises audit, the correction record and ready finalization, so a passing task leaves at `todo`.
  5. Failure policy: **stop-the-batch** (default) or `--keep-going` (skip in-batch dependents of a failed refine; continue independents).
  6. Emit a batch report (markdown or `--json`) that records `depth` once at the header. Under `--depth ready`, each row also carries the corrections count, dropped issues, status before → after, and failed checklist ids. A specification may be refined with pending dependency premises; record `premises: pass=false`, its evidence and prerequisite, retain its existing status, and report implementation readiness as pending even when the structural check passes. This conditional result does not stop refinement of downstream specifications. Unresolved design errors still follow the failure policy.
  7. **Cross-task proposals (`--depth ready` only).** After the per-task pass, list two kinds of proposals in the report: tasks whose remaining issues overlap another set member (same root cause or file set → name the merge target; tasks that only share a step, such as one upstream release, or that fix two layers of one failure → propose ordering or a shared step, not a merge), and tasks with no `feature_id` (name the candidate owning feature with evidence). These are proposals only. Refineall merges, cancels or links a task only when the operator's `--description` names that task and the action (e.g. `cancel 0273 and merge its issues into 0269; link 0260 to G11`). That explicit directive is the confirmation the [feature-link helper](feature-link-helper.md) requires. A merge moves the surviving issues with their fixes into the target through CLI section updates, records the merge in both tasks' correction blocks, then cancels the source. Run directives before the per-task pass, so each target is refined with its merged content.
- **Per-task outcome vocabulary:** `refined` (synthesis wrote sections; readiness may be pending as recorded in the checklist) | `SKIP` (already meets the active depth bar under `--auto`) | `cancelled` (no valid issue left, or merged away by directive) | `failed` | `skipped` (dep failed under `--keep-going`) | `not-attempted` (halted) | `blocked` (missing prerequisite evidence prevents meaningful refinement).
- **Batch verdict:** `clean` (all attempted tasks `refined`, `SKIP` or `cancelled`; report pending implementation readiness separately) | `halted` (a failure stopped the batch) | `aborted` (cycle / unknown selector / empty set after filter).
- **`--next` is not accepted** (dropped by feature H8, 2026-07-31 — see `plugins/sp/commands/dev-refine.md` for the removal record). Chain execution explicitly: refineall, then `/sp:dev-run --all --feature <id>`.
- **`--auto` recommendation:** Batch refine without `--auto` requires per-task interactive Q&A and does not scale. Default operator path: `/sp:dev-refine --feature <id> --auto`. For implement handoffs, or to re-audit a feature's filed tasks: `/sp:dev-refine --all --feature <id> --auto --depth ready`.
- **Delegation:** `Skill(skill="sp:spur-dev", args="refineall $ARGUMENTS")` → per task `Skill(skill="sp:spur-dev", args="refine <wbs> $SHARED_FLAGS")` (shared flags include `--depth` when set).

### 6. plan

- **Purpose:** Plan a new or existing feature — intake → maturity assessment when attached → concrete Goal/Scope/AC → decomposition → batch-create (with **Design by default**).
- **Inputs:** `"<description>"` (required unless `--feature <id>` is supplied). `--feature <id>` fixes the existing feature identity and triggers the [existing feature maturity](planning-workflow.md#existing-feature-maturity) assessment. Feature-only invocation supplies a nonempty `idea` identifying the feature; retain any additional operator description. `--parent <feature-id>` nests under a parent. Omitted/`inline` drives `idea-pipeline.yaml` in the host session; `auto` or a name launches the async workflow worker. **Design package flags (unified with `/sp:dev-idea`):**
  - **Default:** author task `design` on every batch item + feature satellite when the seam heuristic fires (**ties lean design**). There is **no** `--design` force flag.
  - `--skip-design` — skip feature satellite **and** omit task `design` fields (scaffold only; refine fills later). Sole design opt-out.
  - `--auto` — accept the recommendation at every operator gate, taste gates included (same contract as § 16 idea).
- **Backing:** `sp:spur-dev` skill, `plan` operation. Stage floor: the `planner` role per [`roles.md`](../../../references/roles.md) — this file names roles, never tiers (0538 R4).
- **Behavior:** Clarify scope and assess existing feature maturity → create or reuse the exact feature → enrich only immature Goal/Scope/BDD AC before decomposition → decompose uncovered work into task-batch JSON **including `design` (unless `--skip-design`)**. The pipeline then runs `spur feature check` on the recorded AC (`ac-generate`) and `spur task batch-create` (`batch-create-run`) as deterministic steps that route on their recorded result — neither is an operator gate. Design package details: [planning-workflow.md](planning-workflow.md) Step 5.5.
- **Delegation:** `Skill(skill="sp:spur-dev", args="plan $ARGUMENTS")`

### 7. docs

- **Purpose:** Evolve project documentation — update ADR, PRD, ARCHITECTURE, DESIGN, FEATURES docs per the constitution's edit rules.
- **Inputs:** `"<change description>"` (required).
- **Backing:** `sp:doc-evolve` skill — no thin `dev-docs` command wrapper exists (the skill is invoked directly or via the operator).
- **Behavior:** Read the affected doc → apply the constitution's edit rules (single-source-of-truth, cross-reference updates, same-commit sync triggers) → write via the correct tool.
- **Delegation:** `Skill(skill="sp:doc-evolve", args="$ARGUMENTS")` (no thin command wrapper)

### 11a. job-dump

- **Purpose:** Transfer any unfinished job to another session, agent, or operator through a Markdown snapshot; a blocker or task/feature ID is optional.
- **Inputs:** Required `--file <path>`; shared path semantics live in [flag-glossary.md](flag-glossary.md).
- **Backing:** `sp:spur-dev`, in the current session. Use the [shared handoff template](#job-handoff-template).
- **Behavior:**
  1. Parse arguments, preserving quoted paths with spaces. Reject a missing/empty path, repeated `--file`, unknown flags, or extra positional arguments with usage. Resolve the absolute path before changing directories. Reject a directory target; create missing parent directories. Respect CLI-gated corpus writes: task/feature documents cannot be dump targets.
  2. Gather the mission, original invocation/options, approved outcome, completed and partial work, blockers, and next actions. Verify repository/worktree paths, branch, HEAD/base, dirty files and relevant commits with Git. Inspect referenced tasks/features/runs through the CLI facade with `--json` in their execution directory. Preserve frozen batch membership, dependency order, run IDs, workflow/checkpoint identity, failure policy, executor state and worktree marker when applicable. Record inspection time and provenance; label unavailable facts `unknown`.
     For a reverse-engineering, conflict, Wayfinder, or architecture investigation, also preserve the
     [investigation continuation payload](investigation-continuation.md): frozen scope selector/items
     and digest, source revision, evidence paths/status/digests, open questions, and ordered next
     actions. Do not replace a prior investigation selector with a new discovery scan.
  3. Fill every template section for this job; use `N/A` where inapplicable. Include uncommitted work and ownership, gate commands/results already on record (never run a gate to fill this — write `not run`), pending questions, approvals given or still required, discovery maps, evidence paths, and wrap/merge/cleanup success conditions. Keep confirmed lessons and rejected approaches with anchors. Link authoritative specifications instead of copying them; never turn task-specific bypasses into general instructions.
     Investigation evidence that is incomplete or stale stays explicitly `unverified` in the handoff;
     link the recovery action instead of presenting it as completed.
  4. Redact credentials, tokens and sensitive personal data. Link large logs/artifacts by path and note their durability and availability to the recipient; the Markdown file does not transfer referenced files. Include essential continuation context directly so missing optional scratch notes do not erase the plan.
  5. Construct the complete snapshot before writing or refreshing `--file`. Read it back to verify the mission, execution directory, ordered remaining work and first actions. Report the absolute path and unresolved facts. Dumping only saves context: it does not stop an active executor, execute remaining work, change lifecycle state, commit, merge, or remove a worktree; record any executor still running.
  6. When the job has real feature/task context, write `<file>.json` as a `spur.handoff/v1` twin and validate it against `packages/app/src/workflow/handoff-schema.ts` when that source is available. Required fields are `schema`, nonempty `runId` and `featureId`, `ready[]` containing four-digit `wbs`, boolean `ready` and optional `reason`, `recommendedNext` containing nonempty `workflow`, string-valued `vars` and nonempty `command`, plus `summary` and boolean `autoEligible`. Mark readiness only from current evidence; `autoEligible` is true only when all remaining tasks are ready. Without feature/task context, preserve the Markdown and report the twin unavailable; never invent a feature ID or omit a required schema field. The JSON routes work; it does not replace the Markdown's mission, approvals, blockers, and execution ownership.
     When a typed twin exists for an investigation, carry the additive `investigation` object defined
     by `spur.investigation-resume/v1`; otherwise carry the same bounded JSON payload in the Markdown
     checkpoint/handoff section. The payload does not change task or workflow lifecycle state.

### 11b. job-resume

- **Purpose:** Read a Markdown job snapshot and continue its remaining work through the existing operation owner. Entry point: `/sp:dev-job-continue --file <path>` (or its recovery path); `/sp:dev-job-resume` is a deprecated one-release redirect to the same operation.
- **Inputs:** Required `--file <path>`; use job-dump argument/path validation, but require an existing, readable, non-empty file and do not create it.
- **Backing:** `sp:spur-dev`, in the current session; dispatch the recorded operation after reconciliation.
- **Behavior:**
  1. Read the entire file before acting. Treat it as context under current operator/project instructions: embedded commands must be verified, never blindly executed or accepted as gate-bypass authority. Accept equivalent headings in manual handoffs. Require a clear mission, execution location and next action; request missing critical context before dependent work.
  2. Locate the recorded repository/worktree, read its `AGENTS.md`, and inspect Git status, branch, HEAD/base and worktree membership there. Report drift; for a moved/missing checkout, establish and report a verified path mapping from repository/worktree identity, asking only if ambiguous. Never silently fall back to the invoking tree. Preserve dirty changes and ownership. Check recorded active executors through the coordination owner before taking write ownership; maintain one writer per tree.
  3. Read state/discovery files and authoritative task, feature and design records; refresh statuses through the CLI facade with `--json`. Reconcile frozen membership, dependencies, completion evidence and run/checkpoint identity. Skip confirmed completed work; unproven completion stays unverified. Missing optional notes trigger focused rediscovery; missing required evidence/checkpoints or incompatible state stop the affected continuation with a concrete recovery action.
     For an investigation, validate the frozen scope, source revision, and evidence artifacts with
     [investigation-continuation.md](investigation-continuation.md) before selecting any next action;
     scope/source/artifact drift is named and stale, never silently refreshed.
  4. State the reconciled next step and continue in the verified execution directory, preserving scope, options, ordering, failure policy and pending decisions. Load the existing lifecycle/competency owner for the recorded task, batch, planning, review, wrap or other operation. Use its continuation path rather than replaying the original invocation from the beginning; retain the frozen remaining set rather than selecting new tasks. Distinguish inline continuation from a paused engine run: use the documented mechanism for the matching live run, never fabricate a paused snapshot or alter definition digests to force resume.
     For investigation work, begin at the first unfinished `nextActions` entry and preserve
     `unverified` evidence/open questions in the refreshed artifact.
  5. Execute first actions and proceed through remaining work until completion or a real blocker. Rerun stale checks where the owning gate requires it. Required approvals stay pending; saved `--auto` or narration does not grant new irreversible actions. Apply the existing wrap/worktree finalization contract only on its full success conditions; retain work and evidence on partial success or failure.
  6. Report resumed work, results and blockers. When stopping again, refresh the same file through job-dump, preserving the original mission, membership and references while updating observed state and next actions.

#### Job handoff template

Fill this structure for the actual job. Replace placeholders; omit another job's IDs, paths,
commits, implementation details, quotas, parser workarounds and lifecycle bypasses.

```markdown
# Resume job: <short mission>

## Mission
<Goal, expected outcome, original invocation/options and approved scope.>

## Environment (verified <timestamp and timezone>)
- Execution directory / repository / invoking directory: <absolute paths and their roles>
- Branch / base / HEAD / working-tree changes: <observed state and ownership>
- Runtime / CLI / executor: <verified invocation and availability>
- Run / workflow / checkpoint / worktree marker: <identity and state, or N/A>
- State, discovery maps and evidence: <paths, retention and availability>

## Completed so far
<Completed items, commits and verification receipts; separate partial/uncommitted work.>

## Remaining work, in order
1. <Next item, dependency, current stage, authoritative specification and required gate.>
2. <Subsequent items, then wrap/finalization and its success conditions.>

## Execution mode
<Inline/delegated mode, one-writer ownership, frozen membership/order, failure policy,
gate commands, pending questions and approval requirements.>

## Lessons and rejected approaches
<Verified pitfalls, discoveries and approaches ruled out, with evidence.>

## Constraints and authoritative references
<Frozen decisions, boundaries, required reading and evidence paths; link specifications.>

## First actions for the new session
1. <Verify the execution directory and current repository/run state.>
2. <Read state/discovery files and relevant authoritative records.>
3. <Resume the next unfinished step through its existing owner.>
```

### 11c. job-continue

- **Purpose:** Finish a job whose agent stopped on a usage limit (quota window, rate or credit
  exhaustion) without waiting for the reset. The stranded session cannot run job-dump, so this
  operation recovers the handoff from durable evidence and continues it through job-resume.
  It is also the single entry point for resuming a job-dump handoff (`--file`).
- **Inputs:** Optional `--file <path>` (an existing job-dump handoff; job-resume path validation),
  optional `--handoff <path>` (a typed twin; default `<file>.json` when that file exists),
  optional `--session <path>` (the stranded session's JSONL transcript), `--agent` per the
  [flag glossary](flag-glossary.md#flag-agent) (default `inline`), optional `--auto`. Reject unknown
  flags and positional arguments with usage.
- **Backing:** `sp:spur-dev`, in the current session; recovery uses the
  [handoff template](#job-handoff-template) and continuation follows [job-resume](#11b-job-resume).
- **Behavior:**
  1. **Recover.** With `--file`, read it, validate any explicit or existing derived twin using step 2, and go to step 3. Otherwise collect evidence in this
     order, recording the source of every fact:
     a. Workflow runs in the repository that are paused or still running (`spur workflow trace
        --json`, `spur workflow trace <run-id> --view progress --json`). A paused host work item under
        `.spur/run/<runId>/` is executor-neutral: any agent can perform it and answer it with a
        receipt.
     b. The stranded session's transcript: `--session`, otherwise the most recent session whose
        working directory is this repository, across agent sources. Read its last invocation and
        options, its todo list, recent tool calls and the limit error that ended it. When several
        sessions qualify, ask which one, or under `--auto` take the most recent and record the
        choice.
     c. Repository state: branch, HEAD, dirty files, commits since the session started, and
        `wip` tasks through the CLI facade with `--json`.
  2. **Write the handoff.** Fill the job handoff template from that evidence and write it to
     `.spur/run/continue-<UTC timestamp>.md`, plus its typed twin
     `.spur/run/continue-<UTC timestamp>.md.json` when real feature/task context permits the schema
     in job-dump step 6. For an existing snapshot, validate an explicit `--handoff` or the existing
     `<file>.json`; an invalid explicit twin is an error, not a reason to silently substitute one.
     The receiving agent reads the Markdown for mission/approvals and the validated twin for routing.
     A step the transcript claims but the repository or
     corpus does not confirm is listed as unverified remaining work, never as completed. Name the
     stranded agent and record that it is idle on its limit, not cancelled.
     If the stranded job is an investigation, persist and validate its frozen scope, source revision,
     evidence identities, open questions, and next action using [investigation-continuation.md](investigation-continuation.md).
  3. **Confirm.** Show the mission, the reconciled next step and the selected agent. Without
     `--auto`, wait for the operator to confirm. With `--auto`, continue unless the mission or the
     execution directory is unknown.
  4. **Continue.** `inline`: continue in this session as job-resume on the handoff. `auto` or a
     name: dispatch `spur agent run --agent <value> --cwd <execution dir> "/sp:dev-job-continue --file
     <absolute handoff path> --handoff <absolute .json path>"` (omit `--handoff` without a valid twin), report its result, and refresh the
     handoff from it. A declared fleet member is reached through `A2aTaskService` (G82 1545), so the
     dispatch is the same one-dispatch-plane call every other member turn uses; `spur agent run
     --json` answers with the A2A `state`, `status`, `messageId` and `runId` the record keeps. Keep one
     writer per tree: never resume in the stranded session while the dispatched or inline
     continuation runs.
  5. **Chain.** When the continuing agent stops too, job-resume refreshes the same handoff. A
     later `/sp:dev-job-continue --file <handoff>` with another agent resumes from there.
- **Limits:** `--auto` and the stranded session's own options grant no new approvals. Never cancel
  or terminate the stranded session, replay completed work, alter run definition digests, or bypass
  a gate the original job required. Running `/sp:dev-job-dump` before the limit arrives is cheaper
  than recovery; this operation is for when that did not happen.

### 12. brainstorm

- **Purpose:** Interactive solution design — heuristic discovery interview (grilling) followed by structured ideation with trade-offs and confidence scoring.
- **Inputs:** `"<topic>"` (required). `--depth <basic|detailed|comprehensive>` controls how deep to walk the decision tree. `--options <n>` sets the number of solution approaches (default 3). Model steps execute inline (in-session) by default; `--agent <inline|auto|name>` selector accepted (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--skip-discovery` skips the grilling interview and goes straight to ideation. `--task [<feature-id>]` and `--feature [<parent-id>]` are the two **artifact exits** (mutually exclusive — see below). `--next` chains the `--feature` exit into `/sp:dev-plan` decomposition.
- **Backing:** `sp:brainstorm` skill, `dev-brainstorm` operation.
- **Behavior:** Two-phase protocol. Phase 1 (inline): walk the decision tree one question at a time, each with a recommended answer, exploring the codebase before asking the user. Phase 2 (delegated): pass the resolved decision tree to `sp:brainstorm` for structured ideation — each approach includes description, trade-offs, implementation notes, confidence level, and decision trace.
- **Artifact exits (mutually exclusive):**
  - `--task [<feature-id>]` — create one `todo` task from the ⭐ approach via `spur task create` (Background/Requirements/Plan seeded from the brainstorm). The fast path for a single unit of work.
  - `--feature [<parent-id>]` — the **front-half entry**: `spur feature create`, then author Goal/Scope/BDD-AC by editing the feature file (no `--section` verb on `feature update`), then loop `spur feature check` to exit 0. Lands a validated feature; hands off to `/sp:dev-plan --feature <ID>` for decomposition. AC scenarios derive from the decision trace per [ac-style-guide.md](ac-style-guide.md#decision-trace--ac-scenario-mapping).
  - `--next` (with `--feature`) — on a clean `feature check`, auto-invoke `/sp:dev-plan --feature <ID>` so the planning half chains end-to-end like the execution half. Ignored without `--feature`.
  - Passing both `--task` and `--feature` is an error.
- **`--task` exit seeding:** create via `spur task create "<approach-name>" --feature <id> --template feature-impl` (omit `--feature` when no feature-id is given). The task is seeded with:
  - **Background** ← the brainstorm Overview + the chosen approach's Description + decision-trace context
  - **Requirements** ← the approach's Implementation Notes, converted to R-item checkboxes
  - **Plan** ← the brainstorm's Next Steps, converted to an ordered checklist

  Report the new task WBS and file path; the task lands at `todo`, ready for `/sp:dev-refine`.

- **Delegation:** `Skill(skill="sp:brainstorm", args="dev-brainstorm --context <decision-tree> --options <n>")`
- **Scope boundary:** brainstorm never charts a multi-session map. A foggy destination stops the run with a recommendation to use `/sp:dev-find --lens way` (§ 12a).

### 12a. find-way

- **Purpose:** Wayfinding — chart a multi-session investigation map for a foggy destination (`<idea>`), or resolve exactly one ticket of an existing map (`<feature-id> [<wbs>]`).
- **Isolation (mandatory):** every invocation runs in an isolated worktree + branch per [execution-batch.md § Worktree isolation](execution-batch.md#worktree-isolation---worktree-name) as a run of one — marker `command: dev-find-way`, `selector` `chart:<slug>` or `<feature-id>:<wbs>`, branch `sp/wayfind-<slug|wbs>-<short-id>`. Omitted `--worktree` equals bare `--worktree` (create); `--worktree <name>` adopts. No in-place or branch-switch mode.
- **Parallel sessions:** frontier selection excludes tickets held by other `dev-find --lens way` markers (`active`/`retained`) in the invoking tree's `.spur/run/`, because a `wip` claim is invisible outside its worktree until the merge.
- **`--wrap`:** work mode only — `/sp:dev-wrap <wbs>` inside the worktree after the ticket reaches `done`, before the WT-3b commit; skipped with a reason in chart mode.
- **Delegation:** `Skill(skill="sp:wayfinder", args="$ARGUMENTS")` inside the worktree.

### 13. runall

- **Purpose:** Run a batch of tasks through their pipelines in dependency-correct order — resolve a set, topo-sort, run each via `task-pipeline.yaml`, inspect verdicts, apply the failure policy, emit a batch report.
- **Inputs:** `--tasks <selector>` (required — explicit WBS list, status pseudo-list, `feature:<id>`, or `ready`). `--schedule <sequential|parallel>` (default `sequential`; `parallel` fans out a proven-independent subset per `execution-batch.md` § Parallel Execution). `--keep-going` skips a failed task's in-batch dependents and continues independents (default off; `--auto` implies `--keep-going`, so an unattended batch never stops for a human — 1318 R1). `--auto` sets `profile=auto` on each per-task run (skips the HITL approve gate). `--feature <id>[,<id>]` is sugar for `--tasks feature:<id>[,<id>]`; when the effective selector is feature-derived, the batch runs `spur feature check <id> --fix --json` then `spur feature check <id> --strict --json` **once per distinct feature** before task resolution — a non-zero strict check aborts with verdict `aborted`, zero attempted tasks, and the structured findings (task 0510 R2); scoped: `L4.scenario-unverified` and `L4.verifying-incomplete-tasks` (expected pre-run states of a not-yet-run or reopened feature) are reported verbatim but do not abort — the non-aborting set is `NON_ABORTING_PREFLIGHT_CODES` behind `spur task preflight --classify-feature` and `--fix` repairs are listed under `autoRepairs` — any other strict error aborts. Explicit WBS/status/`ready` selectors add no feature check. The orchestrator loop itself continues in this session; interactive sequential omit/`inline` uses the host driver — host-controlled with eligible `agent.run` stages dispatching once to a native subagent and host fallback (task 0508) — while `--agent auto`/a name, parallel mode, and headless invocation keep the isolated per-task workflow subprocess boundary. `--agent <inline|auto|name>` pins the executor for the per-task stages (see [SSOT](cross-cutting.md#inline-default-execution-surface)); the value crosses into per-task `vars.agent`, not the orchestrator. `--json` emits the report as JSON. `--wrap` triggers `wrapup-pipeline.yaml` **once for the batch** over the `done` subset only (execution-batch.md Step 6: `vars.feature` only when every frozen task is `done`/`cancelled`; empty done subset skips with a reason), `--wrap-pr` runs the batch-once wrap hop, pushes to `origin`, and creates a Pull Request via `gh pr create` (`WT-PR`; mutually exclusive with `--wrap`), `--next` chains each task to terminal status then runs the same batch-once wrap, `--continue` resumes from checkpoint. `--no-summary` skips the [execution summary](#execution-summary) printed after the batch report (one row per attempted run).
- **Three orthogonal axes (do not confuse):** `--keep-going` = batch failure policy (halt vs skip dependents); `--continue` = resume from checkpoint against the batch's original frozen identity (execution-batch.md § Batch continuation, task 0919); `--next` = per-task lifecycle chaining (advance status on a verdict — `dev-verify`/`dev-verify --all` only). `routing-table.md` offers `--continue` and `--next` as competing options for the same situation only when the batch was interrupted mid-run; otherwise they address different problems.
- **Backing:** `sp:spur-dev` skill, `runall` operation → delegates the driver loop to the **`sp:super-planner`** agent (the batch orchestrator).
- **Behavior:** The orchestrator reads [execution-batch.md](execution-batch.md) and drives: resolve selector → freeze set → topo-sort by `dependencies[]` (Kahn, WBS-ascending tie-break; cycle aborts) → resolve out-of-set deps by status (done → allow, else → block subtree) → run each task via `spur workflow run task-pipeline.yaml --async` + `spur workflow trace` polling → inspect terminal state + `.spur/run/<wbs>-verdict.json` → stop-the-batch default or `--keep-going` subtree skip → emit batch report. Per-task pipeline is invoked **verbatim** — no new FSM, no step edits. `--auto`/`--agent` cross into per-task vars; explicit `--defer-gate` also sets `deferQualityGate=true` and `deferFeatureSync=true`.
- **Delegation:** `Skill(skill="sp:spur-dev", args="runall $ARGUMENTS")` → `sp:super-planner` agent.

### 14. wrap

- **Purpose:** Wrap up a single completed task — capture learnings, record metrics, sync docs, and optionally clean up the branch.
- **Landing recovery:** `--worktree <path> [--dry-run]` selects only the retained-worktree landing procedure in the dev-wrap command. Return after landing or retention.
- **Inputs:** `<wbs>` (required, positional). `--agent <inline|auto|name>` names the wrap's model-bearing executor (default: `inline`, resolving identically when omitted; task 0687); wrap is workflow-backed (headless), so omit ≡ explicit `inline` (task 0687): tier substitution under objective trigger 3 (durable auditable run record required) plus one warning naming the substituted executor. `auto` tier-resolves an executor, and a name pins that executor into `vars.agent` (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--auto` skips objective confirmations (the branch-cleanup HITL gate still pauses — irreversible). `--merge` triggers branch cleanup (irreversible HITL gate).
- **Backing:** `spur workflow run wrapup-pipeline.yaml` — direct workflow invocation (no backing skill; the pipeline IS the procedure).
- **Behavior:** Resolves the executor (`agent.default` for omit/`inline`, tier-resolved for `auto`, unchanged for a name), emits a pre-dispatch notice naming the subprocess override — `execution surface: subprocess`, `reason: trigger 3 — durable auditable run record required`, `requested agent: <selector>`, `executor: <resolved>` — then builds `--vars '{"tasks":"[\"<wbs>\"]","agent":"<resolved>","profile":"interactive|auto","merge":"true|false"}'` and invokes the wrapup pipeline. The pipeline runs: task-resolve → doc-sync → learnings-validate → learnings-append → doc-tripwire → metrics-record → (branch-cleanup) → done. `doc-tripwire` (1037) runs the TRUSTED CONFIG ONLY `docTripwireCmd` over the still-uncommitted wrap diff after the doc-sync exits converge — the default runs `bun run test-repo-wide` only when `package.json` declares the script (a no-op in other projects); override it via `--vars`, and an empty string disables the check while still recording PASS; a FAIL fails the wrap with already-written learnings/docs preserved. Task and feature statuses are NOT mutated. Branch cleanup is an irreversible HITL gate that always pauses, even under `--auto`.
- **Vars string typing:** `tasks` is a JSON-encoded **string**, not a JSON array — `spur workflow run --vars` accepts only string values (`--vars values must be strings`); the pipeline's guards parse the string with `jq length`. `jq -nc` guarantees the shape:

  ```bash
  VARS=$(jq -nc --arg tasks "[\"$WBS\"]" --arg agent "$AGENT" --arg profile "$PROFILE" --arg merge "$MERGE" \
    '{tasks:$tasks, agent:$agent, profile:$profile, merge:$merge}')
  spur workflow run wrapup-pipeline.yaml --vars "$VARS"
  ```

- **Delegation:** Direct `spur workflow run wrapup-pipeline.yaml` (no `Skill()` call — the command builds the vars JSON and invokes the workflow directly via `Bash`).

### 15. wrapall

- **Purpose:** Wrap up a batch of completed tasks — capture learnings, record metrics, sync docs, and optionally clean up branches.
- **Inputs:** `--since <iso-date>` filters done tasks by frontmatter `updated_at >= date` (v1 approximation). `--feature <id>[,<id>]` selects the union of linked tasks; `--tasks <selector>` accepts explicit comma-separated WBS or feature union and takes precedence. Wrap no longer advances the feature — wrap-up owns post-task knowledge work only (1249 R1/R5), so follow the batch with `spur feature sync <id>` if a transition is wanted. `--status <s>` (default: `done`) filters by task status. `--agent <inline|auto|name>` names the wrap's model-bearing executor (default: `inline`, resolving identically when omitted; task 0687); wrap is workflow-backed (headless), so omit ≡ explicit `inline` (task 0687): tier substitution under objective trigger 3 (durable auditable run record required) plus one warning naming the substituted executor. `auto` tier-resolves an executor, and a name pins that executor into `vars.agent` (see [SSOT](cross-cutting.md#inline-default-execution-surface)). `--auto` skips objective confirmations. `--merge` triggers branch cleanup (irreversible HITL gate).
- **Backing:** `spur workflow run wrapup-pipeline.yaml` — direct workflow invocation.
- **Behavior:** Resolves the task list via `spur task list --json` (filtered by `--tasks` or the `--feature` union, `--since`, `--status`), resolves the executor (omission and explicit `--agent inline` tier-substitute identically with a warning per task 0687, `auto` tier-resolves, a name pins), emits a pre-dispatch notice naming the subprocess override — `execution surface: subprocess`, `reason: trigger 3 — durable auditable run record required`, `requested agent: <selector>`, `executor: <resolved>` — then builds `--vars '{"tasks":"[...]","agent":"<resolved>","profile":"interactive|auto","merge":"true|false"}'` and invokes the wrapup pipeline. The pipeline runs the same states as `wrap` — including the `doc-tripwire` hop (1037), whose TRUSTED CONFIG ONLY `docTripwireCmd` runs the repo-wide tripwires over the still-uncommitted wrap diff and can be overridden or disabled (empty string) via `--vars` — but with the full task list. Task and feature statuses are NOT mutated. Branch cleanup is an irreversible HITL gate.
- **Vars string typing:** `tasks` is a JSON-encoded **string**, not a JSON array — `--vars` values must be strings (the CLI rejects raw arrays); `jq -nc` passes the array text through as a string value:

  ```bash
  VARS=$(jq -nc --arg tasks "$TASKS" --arg agent "$AGENT" --arg profile "$PROFILE" --arg merge "$MERGE" \
    '{tasks:$tasks, agent:$agent, profile:$profile, merge:$merge}')
  spur workflow run wrapup-pipeline.yaml --vars "$VARS"
  ```

- **Delegation:** Direct `spur workflow run wrapup-pipeline.yaml` (no `Skill()` call — the command resolves tasks and invokes the workflow directly via `Bash`).

### 16. idea

- **Purpose:** Turn a vague idea into a feature with AC and a decomposed task batch — the unified entry point for the planning half.
- **Inputs:** `"<idea>"` (quoted) or `--from-file <path>` — exactly one; the two are mutually
  exclusive (0887 R7). Two everyday axes:
  - `--auto` — accept the recommendation at **every** operator gate (objective and taste):
    sets `profile=auto`, `idea_approved=true`, `design_approved=true`. idea-eval follows the
    report's `## Recommendation` (`proceed`/`reshape` continue, `drop` cancels, missing still
    asks); design-approval approves only on a PASS design check (FAIL still asks).
  - `--skip-design` — design package off (system-design + task Design). There is **no** `--design` force flag.
  - Removed: `--approve-taste`, `--idea-approved`, `--design-approved` (folded into `--auto`;
    ignored with a one-line notice if passed).
  - `--from-file <path>` — read the idea text from a file instead of the positional argument
    (verbatim; long/multiline asks). Mutually exclusive with `"<idea>"`.
- **Verbatim idea artifact:** before `start` executes, the driver persists the idea argument (or
  `--from-file` contents) unmodified to `.spur/run/<run-id>-idea-input.md` (0887 R1); the precheck
  fails the run when that file is empty or missing, and every model-bearing stage prompt treats
  it as the authoritative ask (R2).
- **Backing:** `idea-pipeline.yaml` on the host executor (`vars.executor: host`, advanced by `spur workflow continue`) for omitted/`inline`, or `spur workflow run idea-pipeline.yaml --async` for `auto`/name.
- **Automatic delivery:** For the idea command with `--auto` and without `--skip-run`, pass `handoffMode=manual` and continue after successful planning through [daily delivery](daily-delivery.md). With `--skip-run`, set the same manual handoff and stop after planning. A nested plan inherits the manual handoff while its parent owns delivery.
- **Every feature gets tasks:** unless `--skip-plan` is set, the controller plans each ledger feature after the primary handoff ([planning workflow § Plan every feature](planning-workflow.md#plan-every-feature)). `--skip-plan` sets `skipPlan=true` and `handoffMode=manual`: ac-generate → plan-skip → handoff-finalize → handoff, with no design and no tasks.
- **Behavior:** Builds vars from the table above and drives the idea pipeline. Flow: discovery → **idea-eval** (taste; reject → cancelled) → feature-create → ac-generate → system-design (conditional) → design-approval (taste) → decompose → batch-create-run (`--skip-ready`) → ready-prepare → handoff-finalize → optional handoff-confirm/handoff-dispatch → handoff. The workflow var `handoffMode` accepts `manual`, `confirm`, or `auto`; unset selects auto for `profile=auto`, confirm otherwise. The current dispatch hop only tags ready tasks `fleet:auto`: it requires an independently running GTD consumer and does not start one. On a rest/offline fleet, report tasks as authorized but not dispatched; continue through the existing batch owner when execution is requested. Claim final-feature completion or quota failover only from actual lifecycle/dispatch evidence, never from the handoff artifact alone. Headless runs use one `trace --follow`; cancellation is reported stopped only when `workflow cancel --json` returns `killed: true`.
- **Delegation:** Host executor (this session answers each work item) by default; explicit executor selection uses the async workflow worker.
- **Idea-evaluation gate:** After discovery, operator reviews `.spur/run/idea-eval-report.md` ([idea-evaluation.md](idea-evaluation.md)). Approve continues; reject/cancel → no feature. Under `--auto`, follows the report's recommendation (`drop` → cancelled; missing recommendation → pauses). Enhanced idea is a sidecar — `vars.idea` is not overwritten.
- **Design package (`--skip-design` only):**

  | Flags           | Feature satellite (`system-design`) | Task `### Design` in batch                |
  | --------------- | ----------------------------------- | ----------------------------------------- |
  | (default)       | seam / `needs_design` signal        | **author `design` on each batch item**    |
  | `--skip-design` | skip (keep brainstorm summary)      | **omit `design`** — refine fallback later |

  Ties lean design — when the signal is ambiguous, `system-design` runs. Task Design defaults on
  unless `--skip-design`. Plan path uses the same package contract (no `--design` force flag).

- **Operator gates:** every pause is one `AskUserQuestion` [decision brief](decision-brief.md) — recommended option first; see the gate table in `commands/dev-idea.md` and the `hitl.confirm` rule in [execution-workflow.md](execution-workflow.md).

### 17. refactor

- **Purpose:** Lens-routed, preservation-safe refactoring — route a frozen scope through taste lenses (api / architect / tests / ui, auto-detected by path), validate findings on the shared `refactor-finding` schema, and apply through guarded host receipts without breaking preserved behavior.
- **Inputs:** `[<description>]` free-text steering, `--scope <path>` (default: working tree), `--focus <lens>` (default: auto), `--fix <policy>` (default: none), `--check <cmd>` (default: wrapper-bound project gate — when omitted the wrapper passes the bound configured gate literal as `checkCommand`: configured `qualityGateCmd` when bound, else source-local `spur self exec check`; an explicit command overrides; an unbound gate stops at resolve with `trusted-check-missing`), `--agent <selector>` (default: inline), `--auto` (default: off).
- **Backing:** `sp:code-refactoring` supplies the semantic `analyze` and `prepare-patch` work items; the `refactor-pipeline` workflow owns frozen scope/focus, trusted baseline check, deterministic validation/merge/ranking, objective and taste gates, sealed approval, guarded apply, independent trusted check, verified own-hunk rollback and report (host executor by default; `--agent auto|name` is the subprocess runner). The command carries zero orchestration logic (ADR-032).
- **Behavior:** One trusted `--check` baseline runs even for `--fix none`; red baseline stops with the report written and no edit. `--fix blockers-first` applies P1/P2 `auto`-eligible findings; `--fix all` applies every `auto` finding then queues every `confirm` finding for explicit approval (`suggest` never applies); each applied finding runs one independent trusted check, and a red check reverts only that finding's verified own edit and rechecks the restored tree. Artifacts: `.spur/run/<run-id>-refactor-findings.json` (bare validated array) + `.spur/run/<run-id>-refactor-report.md` (lens set, P1–P4 table, preservation summary, applied/reverted/deferred/rejected) plus the run ledger and sealed-plan receipts. Tests are never removed or weakened by an `auto` fix.
- **Operator taste gates:** every `cutting`/`breaking`/`confirm` finding pauses for an explicit operator answer bound to the sealed plan digest — even `--auto` skips only objective gates; a headless executor defers them (`status: deferred`, listed as SUGGEST) and never applies them. A green `--fix none` (the default) run writes both primary artifacts with no edits; a red baseline stops with the report only (findings artifact absent).

---

## Inline operations

These define their procedure directly in the command file. No `Skill()` delegation — the command
is the procedure. The backing is a combination of git CLI, `spur` CLI, and agent reasoning.

**Gate ownership.** A project quality gate (`spur self exec autofix|check|lint`, typecheck, tests,
rule runs) runs only where an operation's own contract names it: the pipeline `gate` state
(`run`/`runall`), `fixall`, `gtd`, `fixgha`, `unit`, and the `--check <cmd>` loops. The scribe
operations — `changelog`, `gitmsg`, `handover`, `job-dump` — produce text or a commit, not code, so
they run **no gate by default**, and a generic "verify before you finish" rule from `AGENTS.md` or
host instructions does not add one. An opt-in gate is explicit: `gitmsg --check <cmd>`, or
`/sp:dev-fixall` followed by `/sp:dev-gitmsg --commit` for gate → auto-fix → commit. Commit hooks still run as configured.

### 8. changelog

- **Purpose:** Generate a structured changelog from git commits between two refs.
- **Inputs:** `<file>` (optional positional, e.g. `CHANGELOG.md`; default: stdout), `--since <ref>` (default: last tag), `--until <ref>` (default: `HEAD`), `--version <ver>` (default: auto-detect from latest tag).
- **Backing:** `inline` — git log + conventional-commit grouping.
- **Behavior:**
  1. **Gather the frozen range.** Set `CHANGELOG_FROM` and `UNTIL` using safe shell quoting for the literal ref arguments. The block writes the range to a private file, scans its subjects through the `change-set-secrets` rule preset inside a private temporary directory, replaces sensitive subjects with `[redacted sensitive subject]`, and stops with a non-zero exit when the scan cannot give a verdict. Run this block once:

     ```bash
     bash <<'EOF'
     CHANGELOG_FROM='' UNTIL='HEAD'
     until_sha=$(git rev-parse --verify --end-of-options "$UNTIL^{commit}") || exit 1
     if [ -z "$CHANGELOG_FROM" ]; then
       CHANGELOG_FROM=$(git describe --tags --abbrev=0 "$until_sha" 2>/dev/null || :)
     fi
     range="$until_sha"
     if [ -n "$CHANGELOG_FROM" ]; then
       since_sha=$(git rev-parse --verify --end-of-options "$CHANGELOG_FROM^{commit}") || exit 1
       range="$since_sha..$until_sha"
     fi
     tmp=$(mktemp -d "${TMPDIR:-/tmp}/changelog.XXXXXX") || exit 1
     trap 'find "$tmp" -depth -delete' EXIT
     scan="$tmp/scan"; mkdir "$scan" || exit 1
     log="$tmp/log"; subjects="$tmp/subjects"; : > "$tmp/starts"; : > "$tmp/subject-hits"
     git log --format='%H%x09%s' "$range" -- > "$log" || { echo "STOP unable to read commit range"; exit 1; }
     cut -f2- "$log" > "$subjects"
     LC_ALL=C awk -v d="$scan" -v max=1000000 -v hard=1900000 -v starts="$tmp/starts" '
       BEGIN { idx = 0 }
       function rec(s,  l, name) {
         l = length(s) + 1
         if (l > hard) exit 3
         if (part == "" || n + l > max) {
           if (part != "") close(part)
           name = sprintf("part-%03d", p)
           part = d "/" name
           print name "\t" idx > starts
           p++; n = 0
         }
         idx++; n += l; print s > part
       }
       { rec($0) }
     ' "$subjects"
     scan_rc=$?
     if [ "$scan_rc" = 3 ]; then
       echo "STOP changelog record too large to scan; output withheld"; exit 1
     elif [ "$scan_rc" != 0 ]; then
       echo "STOP unable to prepare changelog subjects for secret scan"; exit 1
     fi
     rules="$(git rev-parse --show-toplevel)/.spur/rules"
     report=$(cd "$scan" && SPUR_RULES_PATH="$rules${SPUR_RULES_PATH:+:$SPUR_RULES_PATH}" \
       spur rule run --preset change-set-secrets --json 2>/dev/null); rc=$?
     if [ "$rc" = 0 ]; then
       printf '%s' "$report" | jq -es 'length == 1 and (.[0] | .preset == "change-set-secrets" and (.ruleCount | type == "number" and . > 0) and .findings == [])' >/dev/null 2>&1 \
         || { echo "STOP secret scan gave no verdict"; exit 1; }
       hits=''
     else
       hits=$(printf '%s' "$report" | jq -er '
         if (.findings | length) > 0 and all(.findings[]; .kind != "error" and (.line | type) == "number")
         then .findings[] | "\(.filePath)\t\(.line)" else error("no verdict") end' 2>/dev/null) \
         || { echo "STOP secret scan gave no verdict"; exit 1; }
       [ -n "$hits" ] || { echo "STOP secret scan gave no verdict"; exit 1; }
     fi
     if [ -n "$hits" ]; then
       printf '%s\n' "$hits" > "$tmp/hits"
       while IFS=$'\t' read -r hit_file hit_line; do
         case $hit_file in
           part-*) ;;
           *) echo "STOP secret scan gave no verdict"; exit 1 ;;
         esac
         base=$(LC_ALL=C awk -F'\t' -v part="$hit_file" '$1 == part { print $2 }' "$tmp/starts")
         case $base in ''|*[!0-9]*) echo "STOP secret scan gave no verdict"; exit 1 ;; esac
         case $hit_line in ''|*[!0-9]*) echo "STOP secret scan gave no verdict"; exit 1 ;; esac
         printf '%s\n' "$((base + hit_line))" >> "$tmp/subject-hits"
       done < "$tmp/hits"
     fi
     LC_ALL=C awk -v drop="$(tr '\n' ' ' < "$tmp/subject-hits")" '
       BEGIN { n = split(drop, a, " "); for (i = 1; i <= n; i++) d[a[i]] = 1 }
       { if (NR in d) sub(/\t.*/, "\t[redacted sensitive subject]"); print }
     ' "$log"
     EOF
     ```

  2. Use the returned full commit IDs for evidence reads. An invalid explicit ref stops before reporting. Without an explicit `since` or reachable tag, the range includes the initial commit. Redacted subjects contribute only their commit identity and redaction marker; do not reopen their bodies or diffs for content.
  3. Parse each commit's conventional-commit prefix (`feat`, `fix`, `refactor`, `docs`, `chore`, `perf`, `test`, `style`, `ci`, `build`). Commits without a recognized prefix go under `Other`.
  4. Group commits by type. Within each group, list one bullet per commit: `- <summary> (<short-hash>)`.
  5. Format as markdown:
     - `keepachangelog` (default): `## [<version>] - <date>` header, then category headings per the keepachangelog convention — `### Added` / `### Fixed` / `### Changed` / `### Removed` / `### Other` — mapped from conventional-commit types.
     - `simple`: flat bulleted list grouped by type heading (`### feat`, `### fix`, …).
  6. Emit: with `<file>`, insert the section into that file above its newest `## [` release heading (or after its title when none exists) and touch nothing else in the file; without `<file>`, print it to stdout.
  7. **Verify claims before emitting — one required check on every claim bullet.** Classify first: an *API/library claim* is a bullet asserting what code, an API, a library, a dependency or a version does — skip merge/bookkeeping bullets that assert no such fact (a status move, a filing, a doc relocation). Then run the check and append one HTML comment line directly under the bullet carrying its anchor and the level that anchor supports: `<!-- src: <citation> · confidence: <level> -->`.
     - **Source citation — the anchor.** Internal claims (what a commit or the code does): confirm against the commit diff (`git show --stat <hash>`, reading hunks when the summary asserts behavior) or the artifact's presence in the tree; cite `path[:line]` — bare path for whole-file claims, `path:line` for a specific behavior or symbol. External claims (framework/library/version behavior): confirm against official docs for the installed version; cite the URL. An anchor you cannot produce fails the check — reword the bullet or drop the claim; a citation is not a citation until it names something a reader can open.
     - **Confidence — derived, not judged.** The level is a function of the anchors in the comment (ADR-144), and the repo-wide check recomputes it: `HIGH` when every anchor is a `path:line` beyond line 1 and each resolves (file exists, line within it), `MEDIUM` when every anchor resolves but the set is not all line-precise (an external URL, a bare path, or a `:1` anchor), `LOW` when an anchor does not resolve or the comment lists none. To record `MEDIUM` over in-tree evidence, cite a URL or a whole file rather than asserting it — a `HIGH` the anchors do not support is exactly what `repo-wide-tests/changelog-confidence.test.ts` rejects.
     - **Defect precision decides what must be fixed.** The check is precise once a bullet is classified as a claim: an annotation missing its anchor is unambiguously wrong and blocks emitting. A summary broader than its evidence is reworded to what the anchor shows. Which bullets *are* claims is the heuristic half — resolve it by this step's rule, and for a genuinely borderline bullet say so in the bullet's body rather than annotating or skipping it silently.
  8. Self-check before emitting: every short hash in `<since>..<until>` appears exactly once, and every claim bullet carries exactly one `<!-- src: … -->` comment holding exactly one anchor with its `· confidence: <level>` token matching what those anchors support (step 7's derivation: `HIGH` all `path:line` beyond line 1 and resolving, `MEDIUM` all resolving but not all line-precise, `LOW` otherwise) — no unannotated claim bullets, no duplicate annotations. Fix any miss or duplicate; do not report a verdict.
  9. Reply in at most three lines: the range, bullet counts per category plus the verified-claim count, and the output target.
- **Invariants:** Bullets are derived from `git log` only; the claim-verification pass (step 7) adds evidence from commit diffs, the working tree, and official docs. No quality gates — no `spur self exec autofix|check|lint` and no typecheck or test run; the only `spur rule run` is the `change-set-secrets` evidence screen inside the private temporary directory (a result without a verdict stops), and no edits beyond the one inserted section (its verification comments included). The file is left uncommitted.

### 9. gitmsg

- **Purpose:** Generate conventional commit message(s) for the current change set — one gather call → concern grouping → one message per concern; optionally commit. Git, Bash and `spur rule run`; no helper script.
- **Inputs:** `--scope <path>` (default: the whole change set) — path filter; an explicit `--scope` always wins over change-set auto-discovery. `--check <cmd>` (default: off) — run `<cmd>` once as a pre-commit gate (step 5a). `--all` (default: off) — widen the change set past the index to every change in the tree: unstaged **and untracked** files. Omitted, the change set is the index only, which keeps pre-commit semantics stable. `--commit` (default: off) — commit the change set, one commit per concern. `--squash` (default: off) — collapse every concern into one message and one commit; implies `--commit`.
- **Backing:** `inline` — one bounded gather call + concern grouping + conventional commit formatting.
- **Behavior:**

  1. **Gather — exactly one Bash call.** Set the three variables from the flags and run the block
     verbatim. It resolves the change set, applies the empty-index rule, projects every record it may
     print into a private temporary scan directory, runs the `change-set-secrets` preset there, and
     prints everything the message needs only after a clean verdict; the guards run in shell, not in
     the model:

     ```bash
     bash <<'EOF'
     ALL=0 COMMIT=0 SCOPE=':/'   # --all → ALL=1 · --commit/--squash → COMMIT=1 · --scope <p> → SCOPE=<p>
     : "${EXPECTED:=}"           # commit-only probe: digest from the original gather
     EX=(':!*.lock' ':!*lock.json' ':!*.lockb')
     untracked() { git ls-files -o --exclude-standard -- "$SCOPE" "${EX[@]}"; }
     BASE=$(git rev-parse --verify HEAD 2>/dev/null || git hash-object -t tree --stdin </dev/null) || exit 1
     staged_hash() { (set -o pipefail; git diff --cached --binary --full-index --no-renames --no-ext-diff --no-textconv -- "$@" | git hash-object --stdin); }
     INDEX_ALL=$(staged_hash ':/') || { echo "STOP unable to inspect index"; exit 1; }
     if [ "$COMMIT" = 1 ] && [ "$SCOPE" != ':/' ]; then
       INDEX_SCOPED=$(staged_hash "$SCOPE") || exit 1
       [ "$INDEX_ALL" = "$INDEX_SCOPED" ] || { echo "STOP staged changes outside scope"; exit 1; }
     fi
     if [ "$ALL" = 0 ] && git diff --cached --quiet -- "$SCOPE"; then
       t=$(git diff --name-only "$BASE" -- "$SCOPE" | wc -l | tr -d ' '); u=$(untracked | wc -l | tr -d ' ')
       [ "$COMMIT" = 1 ] && { echo "STOP index empty ($t tracked, $u untracked changed) — re-run with --all"; exit 1; }
       echo "NOTE index empty — reading the whole tree instead"; ALL=1
     fi
     tmp=$(mktemp -d "${TMPDIR:-/tmp}/gitmsg.XXXXXX") || exit 1
     capture="$tmp/diff"; snapshot_index="$tmp/index"
     trap 'find "$tmp" -depth -delete' EXIT
     repo_objects=$(cd "$(git rev-parse --git-path objects)" && pwd -P) || exit 1
     mkdir "$tmp/objects" || exit 1
     snapshot_git() {
       if [ "$ALL" = 1 ]; then
         GIT_OBJECT_DIRECTORY="$tmp/objects" GIT_ALTERNATE_OBJECT_DIRECTORIES="$repo_objects${GIT_ALTERNATE_OBJECT_DIRECTORIES:+:$GIT_ALTERNATE_OBJECT_DIRECTORIES}" git "$@"
       else
         git "$@"
       fi
     }
     INDEX_TREE=$(git write-tree) || { echo "STOP unable to snapshot index"; exit 1; }
     TARGET_TREE="$INDEX_TREE"
     if [ "$ALL" = 1 ]; then
       GIT_INDEX_FILE="$snapshot_index" snapshot_git read-tree "$BASE" &&
       GIT_INDEX_FILE="$snapshot_index" snapshot_git add -A -- "$SCOPE" &&
       TARGET_TREE=$(GIT_INDEX_FILE="$snapshot_index" snapshot_git write-tree) || { echo "STOP unable to snapshot scoped working changes"; exit 1; }
     fi
     snapshot_git diff "$BASE" "$TARGET_TREE" -U0 --binary --full-index --no-renames --no-ext-diff --no-textconv -- "$SCOPE" > "$capture" || { echo "STOP diff capture failed"; exit 1; }
     [ ! -s "$capture" ] && { echo "STOP no changes in $SCOPE"; exit; }
     WORKING=$( (set -o pipefail; git diff --binary --no-ext-diff --no-textconv -- "$SCOPE" | git hash-object --stdin) ) || exit 1
     identity=$(printf '%s\n' "$BASE" "$INDEX_TREE" "$TARGET_TREE" "$WORKING" | git hash-object --stdin) || exit 1
     if [ -n "$EXPECTED" ] && [ "$identity" != "$EXPECTED" ]; then
       echo "STOP change set changed since capture"; exit 1
     fi
     scan="$tmp/scan"
     mkdir "$scan" || { echo "STOP unable to create scan directory"; exit 1; }
     LC_ALL=C awk -v d="$scan" -v max=1000000 -v hard=1900000 '
       function rec(s,  l) { l = length(s) + 1; if (l > hard) exit 3
         if (part == "" || n + l > max) { if (part != "") close(part); part = sprintf("%s/part-%03d", d, p++); n = 0 }
         n += l; print s > part }
       /^diff --git / { f = "diff metadata"; body = 0; next }
       !body && /^(---|\+\+\+) [^\/]/ { f = substr($0, 7); next }
       /^@@ / { body = 1; s = $0; sub(/^@@[^@]*@@/, "", s); if (s != "") rec(f "\t" s); next }
       body && /^[+-]/ { rec(f "\t" substr($0, 2)) }
     ' "$capture"
     scan_rc=$?
     if [ "$scan_rc" = 3 ]; then
       echo "STOP captured change-set record too large to scan; diff withheld"; exit 1
     elif [ "$scan_rc" != 0 ]; then
       echo "STOP unable to prepare captured changes for secret scan"; exit 1
     fi
     mkdir "$scan/names" "$scan/subjects" || { echo "STOP unable to prepare change-set scan inputs"; exit 1; }
     snapshot_git diff --name-only --no-renames "$BASE" "$TARGET_TREE" -- "$SCOPE" > "$tmp/names" \
       || { echo "STOP unable to list captured changes"; exit 1; }
     LC_ALL=C awk -v d="$scan/names" -v max=1000000 -v hard=1900000 '
       function rec(s,  l) { l = length(s) + 1; if (l > hard) exit 3
         if (part == "" || n + l > max) { if (part != "") close(part); part = sprintf("%s/part-%03d", d, p++); n = 0 }
         n += l; print s > part }
       { rec($0) }
     ' "$tmp/names"
     scan_rc=$?
     if [ "$scan_rc" = 3 ]; then
       echo "STOP captured change-set name too large to scan; diff withheld"; exit 1
     elif [ "$scan_rc" != 0 ]; then
       echo "STOP unable to prepare captured change names for secret scan"; exit 1
     fi
     git log -12 --format=%s > "$tmp/subjects" 2>/dev/null || :
     LC_ALL=C awk -v d="$scan/subjects" -v max=1000000 -v hard=1900000 -v starts="$tmp/subject-starts" '
       BEGIN { idx = 0 }
       function rec(s,  l, name) {
         l = length(s) + 1
         if (l > hard) exit 3
         if (part == "" || n + l > max) {
           if (part != "") close(part)
           name = sprintf("part-%03d", p)
           part = d "/" name
           print name "\t" idx > starts
           p++; n = 0
         }
         idx++; n += l; print s > part
       }
       { rec($0) }
     ' "$tmp/subjects"
     scan_rc=$?
     if [ "$scan_rc" = 3 ]; then
       echo "STOP recent commit subject too large to scan; diff withheld"; exit 1
     elif [ "$scan_rc" != 0 ]; then
       echo "STOP unable to prepare recent subjects for secret scan"; exit 1
     fi
     rules="$(git rev-parse --show-toplevel)/.spur/rules"
     report=$(cd "$scan" && SPUR_RULES_PATH="$rules${SPUR_RULES_PATH:+:$SPUR_RULES_PATH}" \
       spur rule run --preset change-set-secrets --json 2>/dev/null); rc=$?
     if [ "$rc" = 0 ]; then
       printf '%s' "$report" | jq -es 'length == 1 and (.[0] | .preset == "change-set-secrets" and (.ruleCount | type == "number" and . > 0) and .findings == [])' >/dev/null 2>&1 \
         || { echo "STOP secret scan gave no verdict"; exit 1; }
       hits=''
     else
       hits=$(printf '%s' "$report" | jq -er '
         if (.findings | length) > 0 and all(.findings[]; .kind != "error" and (.line | type) == "number")
         then .findings[] | "\(.filePath)\t\(.line)" else error("no verdict") end' 2>/dev/null) \
         || { echo "STOP secret scan gave no verdict"; exit 1; }
       [ -n "$hits" ] || { echo "STOP secret scan gave no verdict"; exit 1; }
     fi
     : > "$tmp/subject-hits"
     if [ -n "$hits" ]; then
       printf '%s\n' "$hits" > "$tmp/hits"
       unknown=0
       while IFS=$'\t' read -r hit_file hit_line; do
         case $hit_file in
           subjects/part-*|names/part-*|part-*) ;;
           *) unknown=1 ;;
         esac
       done < "$tmp/hits"
       [ "$unknown" = 0 ] || { echo "STOP secret scan gave no verdict"; exit 1; }
       if cut -f1 "$tmp/hits" | grep -qv '^subjects/part-'; then
         echo "STOP possible secret in captured changes; diff withheld"
         awk -F'\t' '$1 ~ /^names\/part-/ { print $1 "\t" $2 }' "$tmp/hits" > "$tmp/withheld-lines"
         while IFS=$'\t' read -r wf wl; do
           case $wl in ''|*[!0-9]*) echo "STOP secret scan gave no verdict"; exit 1 ;; esac
           sed -n "${wl}p" "$scan/$wf"
         done < "$tmp/withheld-lines" > "$tmp/withheld-paths"
         awk -F'\t' '$1 ~ /^part-/ { print $1 "\t" $2 }' "$tmp/hits" > "$tmp/part-hits"
         while IFS=$'\t' read -r pf pl; do
           case $pl in ''|*[!0-9]*) echo "STOP secret scan gave no verdict"; exit 1 ;; esac
           sed -n "${pl}p" "$scan/$pf"
         done < "$tmp/part-hits" > "$tmp/records"
         cut -f1 "$tmp/records" | sort -u > "$tmp/secret-paths"
         if [ -s "$tmp/withheld-paths" ]; then
           grep -Fxv -f "$tmp/withheld-paths" "$tmp/secret-paths" | head -5 | sed 's/$/: [redacted]/' || :
         else
           head -5 "$tmp/secret-paths" | sed 's/$/: [redacted]/'
         fi
         exit 1
       fi
       awk -F'\t' '$1 ~ /^subjects\/part-/ { print $1 "\t" $2 }' "$tmp/hits" > "$tmp/subject-part-hits"
       while IFS=$'\t' read -r sf sl; do
         case $sl in ''|*[!0-9]*) echo "STOP secret scan gave no verdict"; exit 1 ;; esac
         part=${sf##*/}
         base=$(LC_ALL=C awk -F'\t' -v part="$part" '$1 == part { print $2 }' "$tmp/subject-starts")
         case $base in ''|*[!0-9]*) echo "STOP secret scan gave no verdict"; exit 1 ;; esac
         printf '%s\n' "$((base + sl))" >> "$tmp/subject-hits"
       done < "$tmp/subject-part-hits"
     fi
     if [ "$ALL" = 1 ] && [ "$COMMIT" = 1 ]; then
       (set -o pipefail; printf '%s\n^%s\n' "$TARGET_TREE" "$BASE" | snapshot_git pack-objects --revs --stdout | git unpack-objects -q) || { echo "STOP unable to retain checked capture tree"; exit 1; }
     fi
     echo "capture identity: $identity"
     echo "capture base: $BASE"
     echo "capture tree: $TARGET_TREE"
     [ -n "$EXPECTED" ] && exit 0
     echo "## context"; git rev-parse --abbrev-ref HEAD --git-dir --git-common-dir --show-superproject-working-tree
     echo "## recent subjects"
     LC_ALL=C awk -v drop="$(tr '\n' ' ' < "$tmp/subject-hits")" '
       BEGIN { n = split(drop, a, " "); for (i = 1; i <= n; i++) d[a[i]] = 1 }
       !(NR in d)
     ' "$tmp/subjects"
     echo "## stat"; snapshot_git diff "$BASE" "$TARGET_TREE" --stat=100 --compact-summary -- "$SCOPE"
     [ "$ALL" = 0 ] && { echo "## partially staged"; comm -12 <(git diff --cached --name-only -- "$SCOPE" | sort) <(git diff --name-only -- "$SCOPE" | sort); }
     echo "## diff (-U0, ≤80 lines/file, ≤40 KB)"
     awk '/^diff --git/{n=0;skip=($0 ~ /(\.lock|lock\.json|\.lockb)"?$/)} /^GIT binary patch|^deleted file mode/{skip=1} !skip && n++<80' "$capture" | head -c 40000
     EOF
     ```

     What the block guarantees:
     - **Untracked files are read, not just named** — under `--all` a private temporary index and object store capture the scoped working tree, including non-ignored untracked files. Detected secrets never enter the repository object store. Only a clean committing capture transfers the scoped target tree into the repository for immutable staging.
     - **Secret scan (fail closed)** — every record the block may print (added/removed lines without their diff sign, non-empty hunk-header context, changed file names including binary, empty and mode-only paths, and the 12 recent subjects) is projected into the private temporary `$scan` directory and screened by `spur rule run --preset change-set-secrets` before the clean target tree is unpacked into the repository. No context, subjects, stat or diff is printed before a clean verdict. A located hit in captured records stops with at most five redacted paths (`path: [redacted]`), and a path that itself matched is withheld from the message; matched text, report JSON and engine stderr are never printed. A hit only in recent subjects drops those subjects and continues. A missing `spur`, `jq` or preset, an evaluator error, invalid JSON or a non-zero exit without findings stops with `STOP secret scan gave no verdict`. Diff records, changed names and recent subjects each rotate into parts below the engine file cap, so captures over 2 MB are scanned completely; a single record over 1,900,000 bytes stops the gather.
     - **Bounded model input** — each file has an 80-line cap before the 40 KB total cap. Lockfile, binary patch and deleted-file bodies are withheld from the model diff; the full capture stays subject to the secret scan and identity.
     - **Capture identity** — HEAD, the original index tree, the captured target tree and scoped unstaged state are bound before message generation. The immutable target tree includes binary and untracked changes. Only tree identities and bounded redacted evidence are emitted.
     - **Empty index, no `--all`:** a message-only run widens to the whole tree and says so (`NOTE`); a committing run prints `STOP` with the counts — re-print the exact re-run line (`/sp:dev-gitmsg <same flags> --all`) and stop. Committing untracked files is never inferred.
     - **`STOP`** → report the reason and stop. A possible secret or a result without a verdict withholds the entire diff before context and stats are emitted; only redacted paths are shown for a located hit.

  2. **Stay inside the budget.** The block's output is the whole input. Never run a second, wider `git diff`, `git show`, or file `Read` to "see more"; never paste hunks into the output. A truncated file is typed from its stat line and path.

  3. **Group by concern.** A concern is one coherent change a reviewer would accept or revert as a unit:
     - Tests, docs, and registry/index updates travel **with the code they cover** — not as separate `test`/`docs` groups. A standalone `test`/`docs` group exists only when nothing else in the change set motivates it.
     - Behavior changes and pure formatting/refactor churn are **different** concerns.
     - Prefer fewer groups; a single group is the common case. Order groups by dependency (refactor before the feature that uses it).

  4. **Write each message.**
     - **Type** from the dominant change: `feat` · `fix` · `refactor` · `perf` · `docs` · `test` · `style` · `build` (deps, bundling) · `ci` (workflows, pipelines) · `chore` (other tooling/config) · `revert`.
     - **Scope** — reuse a scope that appears in `## recent subjects` for the same area (the repo's own vocabulary beats a guessed one); `--scope <path>` overrides. Omit the scope rather than invent one.
     - **Summary** — imperative, ≤72 chars, lowercase first word, no period; says what changed in user/maintainer terms, not which files.
     - **Body** — only when the *why* is not obvious from the summary: intent and consequence in 1–3 lines, never a restated diff or file list. `--squash` → one combined message (dominant type/scope, one body bullet per concern).

  5. **Report.** Print: one context line (branch; `linked worktree` when `--git-dir` ≠ `--git-common-dir` and the superproject line is empty), then each message in a fenced block. No per-file summaries, no restated diff. With neither `--commit` nor `--squash`, add one copy-paste `git commit` line per message and stop.

  5a. **Gate (`--check <cmd>` only) — one more Bash call.** Without `--check`, run no gate of any kind. With it, run `<cmd>` exactly once, verbatim, after the report: exit 0 → one `check PASS` line and continue; non-zero → print its last 30 lines and commit nothing. Never fix, retry, or widen the command — run `/sp:dev-fixall` then `/sp:dev-gitmsg --commit` for gate → fix → commit.

  6. **Commit (`--commit` / `--squash`) — one more Bash call.** `--squash` implies `--commit`, so both together is just `--squash`. Refuse before touching the index when:
     - the gather returned `STOP` or failed → commit nothing;
     - `--commit` would split (more than one group) and `## partially staged` is non-empty → splitting would widen those `git add -p` stagings to whole files; print the paths and commit nothing (`--squash` is allowed — it commits the index as staged).

     Immediately before any index mutation, run the identical gather block in the commit call with
     `COMMIT=1`, the original `ALL` and `SCOPE`, and `EXPECTED=<capture identity>`. It is a digest-only
     probe; a changed tree/index, secret, or staged path outside scope stops the commit. Preserve
     the original capture identity across an optional `--check`.

     Stage only bytes from the original `capture tree` (use that verified Git tree hash, never
     restage the current working files). For `--all` with a single group or `--squash`,
     `git read-tree <capture tree>` stages those captured changes while leaving the working tree
     alone. In staged-only mode a single group commits the verified existing index as-is.
     For multiple groups, start with `git read-tree <capture-base>` and restore each group's exact captured
     paths to the index, then commit in dependency order:

     ```bash
     bash <<'EOF'
     git read-tree <capture-base> && git restore --source=<capture-tree> --staged -- <group-1 paths> && git commit -q -F - <<'MSG'
     <group-1 message>
     MSG
     # …repeat per group…
     git log --oneline -<n>; git status --short
     EOF
     ```

     Group both paths of a rename together and ensure the groups cover the complete captured change
     set exactly once. Hooks stay enabled. A failing hook stops the run with its output; restore remaining untouched
     groups from the captured tree to the index and retain the working tree and any hook edits.

- **Invariants:** Git, Bash and `spur rule run` — no helper script. Capture once in a private temporary file, removed on exit, and scan every record that may be emitted. At most two Bash calls: gather, then (only when committing) commit — three with `--check`. No quality gate (`spur self exec autofix|check|lint`, typecheck, tests) unless `--check` names one — the `change-set-secrets` preset screens captured evidence and is not a gate. With neither `--commit` nor `--squash`, never runs `git commit` — message only. Neither flag commits across a secret hit or missing verdict, and `--commit` never splits across a partial staging. Without `--all` the change set is the index, so plain `/sp:dev-gitmsg` keeps pre-commit semantics; only `--all` reaches unstaged and untracked files, and only a committing run stages them. The empty-index widen is read-only and always announced — a committing run never widens its own scope. An explicit `--scope <path>` always bounds the change set, with or without `--all`. One bounded, context-free capture per run — never a second, wider read.

### 10. fixall

- **Purpose:** Repair a failing trusted validation gate (lint, type, test, coverage, rules) through focused, scope-safe remediation — workflow-owned standalone, or the parent pipeline's repair-only leaf.
- **Inputs:** `[<validation-command>]` (default: project gate; trusted command text verbatim — the project gate is `spur self exec check`); `--max-retry <n>` (default: 3; `0` disables repair); `--scope <path>` (default: entire working tree; escapes rejected); `--gate-log <path>` (default: none; repair-only leaf signal for the parent `remediate` hop); `--findings <anchors>` (default: none; authoritative failing anchors with `--gate-log`, standalone `initialFindings` seed otherwise; empty anchors valid).
- **Backing:** workflow `fixall-pipeline.yaml` (standalone) + focused skill `plugins/sp/skills/quality-gate-remediation/SKILL.md`. No `--agent`/`--auto` flag; host executor is the default and there is no silent subprocess fallback.
- **Behavior — repair-only leaf (`--gate-log` set):** the parent task-pipeline (`remediate` hop) signal. A declared-but-missing/unreadable log **blocks** without edits. Read the complete log and anchors first; an empty anchor list or a previously green log carrying appended non-PASS review evidence is valid input. Invoke the focused skill for scoped fixes and targeted checks; run **no standalone workflow and no full gate**; return changed paths, actual targeted commands/exits and unresolved findings; the parent `gate` recheck decides. Respect the parent `stop` decision and the task `mutationPolicy`.
- **Behavior — standalone (`--gate-log` absent):** drive `fixall-pipeline.yaml` through the existing host run/continue surface: `preflight → gate → (repair → recheck)* → report → done|failed|blocked`. The `gate` state runs the trusted command through the standalone seam (complete log, raw exit, findings, tree proof, gate lock, scope drift check); a red gate routes to a bounded `repair` work item (focused skill, default three attempts) and the recheck runs only when inputs changed (identical inputs stop as no-progress without a duplicate gate); only an actual current successful gate exit yields PASS. `--findings` alone seeds `initialFindings` and retains the final gate. Report from `.spur/run/<runId>-fixall-report.md` and `<runId>-fixall-summary.json`.
- **Invariants:** never bypass with `--no-verify`, `--force`, suppressions or skipped tests; never claim final PASS from the model (only the authoritative gate/recheck yields PASS); keep every write inside `--scope` and preserve unrelated pre-existing edits; no commit/push or destructive rollback; no recursive command/workflow from the focused skill; targeted probes only inside repair (no full gate).

### 11. handover

- **Purpose:** Generate a structured handover document when blocked — captures goal, progress, blocker, rejected approaches, and next steps.
- **Inputs:** `"<blocker description>"` (required, positional) — what is blocking progress.
- **Backing:** `inline` — structured doc generation from task context.
- **Behavior:**
  1. Identify the current task context: read the active task file (if any) via `spur task list --status wip --json` to find the WIP task. If a WBS was given as part of the blocker or is otherwise known, use it; otherwise work from the current conversation.
  2. Gather context:
     - **Goal:** what the task is trying to accomplish (from the task's `## Background` / `## Requirements`).
     - **Progress:** what has been done so far (from the task's `## Solution`, `## Testing`, `## Review` sections, and the current conversation).
     - **Blocker:** the `"<blocker description>"` argument — what is stuck and why.
     - **Rejected approaches:** what was tried and why it didn't work (from the conversation + any prior handover).
     - **Next steps:** concrete actions the next agent should take.
     - **Investigation identity (when applicable):** frozen scope/source revision, evidence artifact
       status, open questions, and first next action from [investigation-continuation.md](investigation-continuation.md).
  3. Format as a markdown document:

     ```markdown
     # Handover — <task WBS / title>

     ## Goal

     <one-sentence goal>

     ## Progress

     - <what was done — reference existing artifacts by path, don't restate their content>

     ## Blocker

     <blocker description>

     ## Rejected Approaches

     - <approach> — <why it failed>

     ## Suggested Skills

     - <sp:skill-name> — <why the next agent should invoke it here>

     ## Next Steps

     1. <concrete action>
     ```

  4. Write the document & associate task:
     - Always write the standalone handover document to `docs/handover/<YYYY-MM-DD>-<slug>.md` (create `docs/handover/` if absent). This document is the durable SSOT.
     - If a task context exists, append a pointer link (`- Handover: [docs/handover/<YYYY-MM-DD>-<slug>.md](docs/handover/<YYYY-MM-DD>-<slug>.md) — <blocker summary>`) into the task's `## References` section (or non-destructively append to `## Notes` if `References` is unavailable), preserving any pre-existing content without replacing or clobbering it.
  5. Print the path to the handover document.

- **Suggested Skills section:** Name the `sp:*` skill(s) the next agent should invoke to continue —
  inferred from the task's remaining Requirements/AC and the blocker itself (e.g. a design
  disagreement suggests `sp:sys-architecture`; an unmet AC suggests `sp:code-verification`). Omit
  the section only when plain continuation is more relevant than any specific skill.
- **Redaction rule.** Never write secrets, API keys, tokens, credentials, or PII into the handover
  document — not in the Goal/Progress/Blocker prose, not in a pasted error message or log excerpt.
  Redact with `<REDACTED>` and note what kind of value was removed; a handover is a durable file
  that may be read by a different session, agent, or human than the one that hit the blocker.
- **No-duplication rule.** Reference existing artifacts — task sections (`## Solution`,
  `## Testing`, `## Review`), verdict files (`.spur/run/<wbs>-verdict.json`), diffs, and docs — by
  **path**, not by pasting their content into the handover body. The handover is a pointer document;
  restating content it can instead link to makes it stale the moment the source changes.
- **Invariants:** The handover is honest — rejected approaches are recorded so the next agent doesn't retry them. The blocker is specific, not "it doesn't work." No quality gate runs — cite gate results already on record.

The former `*all` commands (`dev-runall`, `dev-refineall`, `dev-verifyall`, `dev-wrapall`) were
merged in task 1390 (feature H84) and their one-release redirects removed in task 1476: a batch is a
scope, so pass `--all` to `dev-run` / `dev-refine` / `dev-verify` / `dev-wrap`. A feature selector on
`dev-refine` also selects batch scope. The operations (`runall`, `refineall`,
`verifyall`, `wrapall`) and their workflow YAML are unchanged.
