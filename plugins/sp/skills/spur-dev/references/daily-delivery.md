# Daily delivery after idea handoff

Keep the invoking planning session as controller. Default to the planner tier in the role table. Honor the
operator’s lower-cost or mission-critical tier selection when supplied. Honor that
selection for planning, refinement and independent verification. Inline means the current
session. To switch tiers, dispatch through `spur agent run --agent <configured-executor>`
with a concrete enabled profile from the effective Spur executor config. Use the first available
standard profile in configured order for implementation and repairs. If none is available,
record the missing tier and pause before increasing cost. When the idea ran on a named
executor, pin verification to that resolved capable executor too. Render canonical command pointers
for the **receiving** executor. For a command basename such as `dev-run`, prepend
`/sp:` on Claude Code, `$sp-` on Codex, `/skill:sp-` on pi/omp, or `/sp-` elsewhere.
Render once from the basename even if the installed controller shows a different spelling.
Pass the prompt as one literal argument, including the dollar sign on Codex.

Use the existing job-dump Markdown format at `.spur/run/<idea-run-id>-delivery.md`.
Update it before dispatch and after every observed terminal result. A job-continue resumes
from that file. Reconcile any recorded in-flight run before starting another writer.

1. Freeze the primary feature and distinct filed/existing feature IDs in this run's follow-up
   ledger. Exclude excluded items. For each follow-up with no tasks, run
   `/sp:dev-plan --feature <id> --auto --agent inline` with its recorded intent and
   `handoffMode=manual` on its engine run. Reuse existing plans. Do not recursively enroll
   new follow-ups or unrelated tasks on a reused feature. Record exact in-scope WBS IDs,
   dependency order and owning run IDs in the job handoff. If membership on an existing
   feature is ambiguous, resolve it before dispatch.
2. Check each frozen task against the current ready-depth evidence. Refine missing, stale or
   failed evidence with `/sp:dev-refine <scope> --auto --agent inline --depth ready`.
   Recheck every member before implementation. Commit the scoped planning corpus so the
   implementation worktree starts from the verified plan. Leave unrelated changes untouched
   and use the worktree preflight if they block isolation. A partial batch is incomplete.
3. Dispatch `/sp:dev-run <scope> --auto --agent inline --worktree --wrap` to the standard
   executor. Use the feature's `--next` only for a complete feature. Throughout these steps
   use a WBS for one task, `--all --tasks <csv>` for an explicit set or
   `--all --feature <id>` for a whole feature. Wait for completion and check per-task results.
   On resume reconcile worktree markers, task receipts and landed commits before retrying.
4. Follow the run owner's worktree landing contract. If successful work was retained, use
   `/sp:dev-wrap --land-worktree <path>`. For any retained tree record its
   path, branch, base and tip. Stop dependent work until integrated. For dirty main, present
   the actual affected paths for approval to commit them. Once authorized, commit only the
   reviewed changes, integrate on a clean base and verify the result. Conflicts requiring a
   scope decision pause the run. Remove a clean worktree and its merged branch only with
   cleanup authorization and proof its tip is reachable from the base.
5. Back on the integrated base run `/sp:dev-verify <scope> --auto --agent inline --force
   --focus all --fix all` in the capable session (add `--next` for a complete feature).
   Check each frozen task's verdict, open requirements and shippable evidence. Resolve remaining
   work and verify affected tasks again. A routed next command alone proves no verdict.
6. Run the operator's explicit gate command when supplied. Otherwise run the project's
   declared `gate` package script with its package manager. Fall back to the configured
   `spur self exec check` action in projects without that script. For a nonzero result dispatch
   `/sp:dev-fixall "<same gate command>"` on standard, or `/sp:dev-unit <source-path>` for measured
   coverage gaps. Route observed GitHub Actions failures to `/sp:dev-fixgha` with the failed
   run and error, preserving approval requirements for external changes. After repairs,
   verify changed scope and rerun the gate on the final integrated contents. Stop on a repeated
   failure without progress. Record final commit, per-task PASS, feature evidence where
   applicable and gate exit in the handoff. Before declaring completion, commit scoped delivery changes
   under project policy and confirm the recorded SHA identifies the verified contents. Report retained work and missing evidence as incomplete.
