# GTD Sweep and Closeout Controller (`/sp:dev-gtd`)

Sweep unfinished features and tasks to `done` in a safe, resumable, fleet-aware loop. This
controller is the fallback (兜底) complement to `/sp:dev-idea` (single-idea delivery) and the project
server's `strategy: gtd` consumer (which only dispatches `todo ∪ wip` tasks already tagged
`fleet:auto`). It composes existing Spur CLI verbs, fleet GTD dispatch, and `/sp:dev-*` commands —
never a second pipeline FSM.

Keep the invoking planning session as controller. Follow the role table in
[roles.md](../../../references/roles.md): planning, refinement, reconciliation, and independent
verification stay in the planner/reviewer tier; implementation and repairs run on the standard tier,
or on the tiers `agent.routing` sets when it is enabled
(either through the project's managed GTD fleet or direct `/sp:dev-run`). Never invent tier literals
or bypass lifecycle guards.

## 1. Domain and selector resolution

Inspect corpus state via `--json` only (`spur feature list --json`, `spur task list --json`, plus
`git worktree list --porcelain` and `spur projects list --fleet --json`). Never scrape human output
or read task/feature folders directly.

Canonical statuses (schema.ts (Spur source: packages/domain/src/planning/schema.ts)):
- **Features:** `backlog`, `active`, `verifying`, `blocked`, `done`, `cancelled`, `deprecated`.
- **Tasks:** `backlog`, `todo`, `wip`, `testing`, `blocked`, `done`, `cancelled`, `deprecated`.

Resolve the candidate domain once and freeze it before execution:

1. **Base domain:**
   - **Default (no `--all`):** kicked-off unfinished work only —
     - features in `active` or `verifying`,
     - any `backlog` feature that already has ≥1 child task in `wip`, `testing`, or `done` while
       sibling tasks remain non-terminal,
     - all non-terminal tasks under those features (`todo`, `wip`, `testing`, plus `backlog` only
       if sibling work has already started), and
     - orphaned tasks (no feature or under a non-selected feature) in `wip` or `testing`.
     Untouched `backlog` features and `backlog`/`todo` tasks outside kicked-off features are left
     alone.
   - **`--all` (domain widening):** every non-terminal feature (`backlog`, `active`, `verifying`)
     and every non-terminal task (`backlog`, `todo`, `wip`, `testing`). Terminal items (`done`,
     `cancelled`, `deprecated`) are excluded.
2. **Explicit restrictors (intersect with base domain; explicit IDs bypass the kicked-off filter):**
   - `--feature <id>[,<id>]`: limit to the named feature(s) and their linked tasks (even if a named
     feature is still `backlog`). Every linked non-terminal task is in scope, `backlog` included,
     because the feature cannot close while one remains.
   - `--tasks <selector>`: limit to the resolved task set (comma WBS list, `feature:<id>`, status
     pseudo-list, or `ready`), plus their parent feature(s) for closeout sync when all linked tasks
     reach `done`.
   - `--status <s>[,<s>]`: keep only items whose canonical status is in the comma list (accepts
     task statuses `backlog|todo|wip|testing|blocked` and feature statuses
     `backlog|active|verifying|blocked`). `blocked` is inspectable under `--dry-run` and reported
     as held during execution.
   - Restrictors narrow which tasks are driven, never the closeout check: the parent feature of any
     driven task stays eligible for step 6 of §4.
3. **Budget (`--max-items <n>`):** cap how many actionable items are driven in one invocation
   (default `5` for the default sweep; `10` under `--all`; all linked non-terminal tasks under
   `--feature`, which takes precedence over `--all`). An explicit `--max-items` always wins.
   Feature closeout does not count toward the budget. Overflow items remain recorded in the durable
   handoff for `/sp:dev-job-continue`.

## 2. Priority order (closest-to-done first)

Always drain work closest to completion before starting fresh implementation, so an interrupted
sweep closes existing WIP instead of opening new unfinished branches:

1. **`verifying` features** whose linked tasks are all `done` (or `active` features whose linked
   tasks are all `done`, needing sync + feature verification).
2. **`testing` tasks** awaiting independent verification, `spur task record`, and guarded `done`.
3. **`wip` tasks** with prior checkpoints, retained worktrees, or active/interrupted fleet attempts.
4. **Ready `todo` tasks** under kicked-off (`active`/`verifying`) features, topo-sorted by
   `spur task batch-plan order` (dependencies first).
5. **Under `--all` or explicit `--feature`:** `backlog` tasks under kicked-off features, then
   unstarted `backlog` features and their `backlog`/`todo` tasks (ordered by feature priority and
   dependencies). In a default sweep, only `backlog` tasks whose sibling work has started (§1).

This order picks the next task; it is not a single pass. A feature whose last task finishes
mid-sweep returns to position 1 (§4 step 6).

## 3. Durable handoff and `--dry-run`

- Use the job-dump Markdown format at `.spur/run/gtd-sweep-<YYYYMMDD-HHMMSS>.md`.
- **`--dry-run`:** print the classified inventory table (bucket, ID, status, planned action, or hold
  reason), then one line per in-scope feature: `closable this sweep`, or the task IDs that keep it
  open and why (held, over budget, outside the filter). Stop without mutating corpus files, tags,
  worktrees, or handoff state.
- **Live run:** write the frozen scope and initial plan to the handoff file before the first
  dispatch, and update it after every observed terminal result or hold. Reconcile any recorded
  in-flight run before starting another writer. On session/quota pause or `--max-items` exhaustion,
  print the exact `/sp:dev-job-continue --file <handoff-path>` resume command.

## 4. Per-bucket closure protocol

Apply `--keep-going` semantics across independent items: when one item halts on a real blocker or
taste gate, mark it `held` (and skip its in-set dependents) and continue independent items.

1. **Held items (`blocked`, `outcome-unknown`, merge-conflict worktree, ambiguous ownership):**
   - Never force-unblock, replay an `outcome-unknown` delivery, or auto-resolve scope conflicts.
   - Record the exact blocker, worktree/run pointer, and required operator action in the handoff
     and final report.
2. **`verifying` features (or `active` features with every linked task terminal and at least one
   `done`):**
   - Verify on a quiet tree: no in-flight writer or pending landing, and corpus updates settled. An
     edit to a checked input during the run refuses certification. If `spur feature check <id> --as
     done --json` reports `L4.feature-receipt-run`, another pass may be live: observe it instead of
     starting a second one, and hold the feature if its owner is unclear.
   - Verify no child task is missing wrap evidence; run `/sp:dev-wrap --all --feature <id>` if
     wrap is incomplete.
   - Run `spur feature check <id> --verify --json` (producing the guarded verification receipt)
     and, on PASS, `spur feature sync <id> --json` right away to transition cleanly to `done`.
   - Read back `spur feature show <id> --json`; sync can succeed without applying a hop, so report
     the feature closed only when its status is `done`.
   - If `feature check --verify` reports failing scenarios or missing task evidence, reopen/route
     the failing task instead of forcing feature status.
3. **`testing` tasks:**
   - Reconcile first: confirm any fleet writer or retained worktree for `<wbs>` has finished and
     its changes are landed on the base ref (if retained cleanly, land via
     `/sp:dev-wrap --worktree <path>` per [daily-delivery.md](daily-delivery.md) step 4).
   - Run `/sp:dev-verify <wbs> --auto --agent inline --force --focus all --fix all` in the
     controller's capable session.
   - Require the verification verdict, `spur task record`, and guarded transition to `done`; read
     back `spur task show <wbs> --json` to confirm `status === "done"` and recorded evidence.
4. **`wip` tasks:**
   - Inspect checkpoints, worktree markers, and fleet attempts (`spur agent trace` /
     `sp_agent_status` when exposed).
   - If an active fleet run owns the task, observe it rather than starting a second writer.
   - If interrupted with a clear terminal failure/stop, resume via `/sp:dev-run <wbs> --continue`
     (honoring `--auto` and the selected owner below).
5. **`todo` and `backlog` tasks:**
   - If a `backlog` feature has no tasks yet (under `--all` or explicit `--feature`), run
     `/sp:dev-plan --feature <id> --auto --agent inline` with `handoffMode=manual` when an
     unambiguous goal/AC exists; pause/hold if requirements are too vague to plan objectively.
   - Check ready-depth evidence; for missing or stale evidence run
     `/sp:dev-refine <wbs> --auto --agent inline --depth ready`. If refinement hits an unresolved
     taste/scope ambiguity without an objective recommendation, mark `held` and continue.
   - **Single-owner implementation dispatch** (reusing [daily-delivery.md](daily-delivery.md) step 3):
     - **Managed GTD fleet** (when `--agent` is omitted or `fleet` and the shared
       [managed GTD admission](daily-delivery.md#managed-gtd-admission) checks pass):
       enroll each dependency-ready task with
       `spur task update <wbs> --add-tag fleet:auto --json` (committed on clean base per
       `daily-delivery.md` §3), stagger dependents until prerequisites land, and follow receipts
       via `spur agent trace <run-id> --follow --json`. Enrollment is not completion: on a
       successful terminal receipt, continue to step 3. If the session must stop first, report the
       task as enrolled and its feature as still open.
     - **Direct dispatch** (when managed GTD prerequisites are not met or an explicit non-fleet
       `--agent` is supplied, and the task has no active fleet tag/attempt/writer): dispatch
       `/sp:dev-run <wbs> --auto --worktree --wrap` on the resolved standard executor, land the
       worktree on success, then continue to step 3 (`testing` → verified `done`).
6. **Feature closeout re-entry (after every task that reaches a terminal status):**
   - Re-read the parent feature's linked tasks. If all are terminal and at least one is `done`, run
     step 2 for that feature before the next `todo`/`backlog` task and before the final gate. This
     does not consume `--max-items`.
   - Otherwise leave the feature open and record its remaining task IDs in the handoff. Never
     cancel, unlink or defer a task just to make its feature closable.
7. **Final gate and report:**
   - If any code changes landed during the sweep, run the project's quality gate (`bun run
     spur-check` or `spur self exec check`) on the integrated base; on failure, route to
     `/sp:dev-fixall` (up to bounded retries) and re-verify before reporting completion.
   - Print a concise sweep summary grouping: **Closed (`done`)**, **Advanced / Enrolled**,
     **Held (HITL required)**, and **Remaining (handoff path)** with per-item evidence.
   - Add **Closure blockers**: for each in-scope feature still open, list every unfinished task with
     its status and reason, any failed verification stage, and the one command to run next.
