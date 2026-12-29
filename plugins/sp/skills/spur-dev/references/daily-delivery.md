# Daily delivery after idea handoff

Keep the invoking planning session as controller. Default to the planner tier in the role table. Honor the
operator’s lower-cost or mission-critical tier selection when supplied. Honor that
selection for planning, refinement and independent verification. Inline means the current
session. To switch tiers, dispatch through `spur agent run --agent <configured-executor>`
with a concrete enabled profile from the effective Spur executor config. When `agent.routing` is
enabled, dispatch implementation with `--agent auto` and let the policy choose tiers, repairs and quota
climbs. Otherwise use the first available standard profile in configured order for implementation and
repairs; if none is available, record the missing tier and pause before increasing cost. When the idea ran on a named
executor, pin verification to that resolved capable executor too. For Spur CLI dispatch,
pass the canonical Claude-style command as one literal argument. The runner resolves the
receiver and translates at launch, including after escalation. For native host invocation
or a displayed handoff, render command pointers
for the **receiving** executor. For a command basename such as `dev-run`, prepend
`/sp:` on Claude Code, `$sp-` on Codex, `/skill:sp-` on pi/omp, or `/sp-` elsewhere.
Render once from the basename even if the installed controller shows a different spelling.
Pass the prompt as one literal argument, including the dollar sign on Codex.

Use the existing job-dump Markdown format at `.spur/run/<idea-run-id>-delivery.md`.
Update it before dispatch and after every observed terminal result. A job-continue resumes
from that file. Reconcile any recorded in-flight run before starting another writer.
Keep the companion [delivery report](#delivery-report) current at each of these boundaries.

1. Freeze the primary feature and distinct filed/existing feature IDs in this run's follow-up
   ledger. Exclude excluded items. Plan each follow-up with no tasks first, per
   [planning workflow § Plan every feature](planning-workflow.md#plan-every-feature). Reuse
   existing plans. Do not enroll new follow-ups or unrelated tasks on a reused feature. Record exact in-scope WBS IDs,
   dependency order and owning run IDs in the job handoff. If membership on an existing
   feature is ambiguous, resolve it before dispatch.
2. Check each frozen task against the current ready-depth evidence. Refine missing, stale or
   failed evidence with `/sp:dev-refine <scope> --auto --agent inline --depth ready`.
   Recheck every member before implementation. Commit the scoped planning corpus so the
   implementation worktree starts from the verified plan. Leave unrelated changes untouched
   and use the worktree preflight if they block isolation. A partial batch is incomplete.
3. Select one implementation owner before the first dispatch using the
   [managed GTD admission](#managed-gtd-admission) checks. Record the decision and frozen
   scope before enrollment. Missing prerequisites select direct dispatch only
   for tasks demonstrably free of an existing fleet tag, attempt or active writer. Before either
   branch dispatches, complete the [delivery preflight](#delivery-preflight) in the actual launch checkout.

   **Managed GTD.** For each authorized ready todo task, recheck identity, dependency
   readiness and assignee, then enroll with `spur task update <wbs> --add-tag fleet:auto --json`.
   Preserve existing assignments. Prepare new tags through the CLI in a
   temporary worktree from the clean planning commit, commit only those task files, and
   fast-forward the base after checking its tip and status. This makes enrollment visible
   to the project server as committed input for new lanes. On a changed base, reconcile
   ownership before retrying. Stagger dependent
   enrollment until prerequisites land. Reconcile previously tagged tasks and interrupted
   wip against their recorded attempts. Use the project server's fenced scheduler and its
   configured lane cap. Record each request key, member and receipt in the handoff.
   Use the registered project server for member status (MCP `sp_agent_status` when exposed)
   and `spur agent trace <run-id> --follow --json` for run lineage. A written tag,
   an accepted message or a timeout cannot establish landing. On a partial or unknown
   outcome keep the original owner and reconcile. Once the landed tasks are done,
   run the existing wrap for the completed scope if wrap evidence is missing, then
   continue at step 5. A task already in testing goes to independent verification
   only after reconciliation confirms its writer has finished and its changes landed.

   **Direct dispatch.** Dispatch `/sp:dev-run <scope> --auto --agent inline --worktree --wrap` to the standard
   executor. Use the feature's `--next` only for a complete feature. Throughout these steps
   use a WBS for one task, `--all --tasks <csv>` for an explicit set or
   `--all --feature <id>` for a whole feature. Wait for completion and check per-task results.
   On resume reconcile worktree markers, task receipts and landed commits before retrying.
4. Follow the run owner's worktree landing contract. If successful work was retained, use
   `/sp:dev-wrap --worktree <path>`. For any retained tree record its
   path, branch, base and tip. Stop dependent work until integrated. For dirty main, present
   the actual affected paths for approval to commit them. Once authorized, commit only the
   reviewed changes, integrate on a clean base and verify the result. Conflicts requiring a
   scope decision pause the run. Remove a clean worktree and its merged branch only with
   cleanup authorization and proof its tip is reachable from the base.
5. Back on the integrated base, execute each planned **integrated acceptance proof** before final
   semantic verification. A browser-facing feature with cross-view interactions needs a real
   browser exercise of the acceptance criteria against the integrated build (reuse the project's
   existing browser/E2E harness). A cross-service feature needs the actual entry-point exercise.
   Record the repeatable command, AC IDs, checkout/tree identity, result and evidence artifact.
   Use an isolated fixture when live data or an active server cannot be safely changed. A blocked
   or failed required proof cannot establish shippability. Route a reproducible defect to the
   standard implementation owner, integrate the fix, and rerun the affected proof on the final tree.
   If no integrated proof applies, record the reason in the delivery report.

   Then run `/sp:dev-verify <scope> --auto --agent inline --force
   --focus all --fix all` in the capable session (add `--next` for a complete feature).
   Each task receives its own semantic review and certification. Batch verification can reuse a
   stable, matching project-wide full gate from another WBS on the same captured tree; record the
   receipt's `reusedFrom` provenance. Custom commands, different trees, light/failed receipts and
   unproven input stability require execution. `--force` still performs the requested task re-audit.
   Check each frozen task's verdict, open requirements and shippable evidence. Resolve remaining
   work and verify affected tasks again. For every WBS require the verification answer,
   the derived verdict and the Testing section written by `spur task record`. When a
   standalone verify finds a task still in testing, follow the inline chain's run-link
   and guarded done transition after PASS. Read back the task with `spur task show`:
   require done, Pipeline verify results and evidence for each required R/AC before
   reporting completion. A green project gate cannot supply missing task evidence.
6. Run the operator's explicit gate command when supplied. Otherwise use the project's
   declared `gate` package script with its package manager, falling back to the configured
   `spur self exec check` action in projects without that script. Consult the current feature and
   task receipts first: if the exact required command (or all of its resolved stages) already has
   a current full PASS on the integrated tree, cite that receipt and do not launch a duplicate gate.
   A complete feature still requires `spur feature check <id> --as done --strict --json` and a
   current feature-verification receipt, including any wider feature-only stages. For a nonzero result dispatch
   `/sp:dev-fixall "<same gate command>"` on standard, or `/sp:dev-unit <source-path>` for measured
   coverage gaps. Route observed GitHub Actions failures to `/sp:dev-fixgha` with the failed
   run and error, preserving approval requirements for external changes. Read the fixgha workflow
   summary; `local-only`, `blocked` and unknown outcomes do not establish remote green. After repairs,
   verify changed scope and rerun the gate on the final integrated contents. Stop on a repeated
   failure without progress. Record final commit, per-task PASS, feature evidence where
   applicable and gate exit in the handoff. Before declaring completion, commit scoped delivery changes
   under project policy and confirm the recorded SHA identifies the verified contents. Report retained work and missing evidence as incomplete.

## Delivery preflight

Run after ready preparation and planning commit, before starting any implementation subprocess or
enrolling a GTD task. Record actual results, not an intended launch:

- Read the frozen scope with `spur task show <wbs> --json` and `spur task preflight <wbs> --operation run --json`.
  Admit only the dependency-ready frontier, defer in-scope dependents until predecessors land,
  and reconcile active attempts/tags before reusing an owner. A failed external prerequisite blocks
  its dependents. A partial frontier is not a complete delivery.
- Inspect `git rev-parse HEAD`, `git status --porcelain`, and `git worktree list --porcelain` in the
  chosen launch checkout. Confirm the scoped planning commit is present, no unrelated changes will
  enter the implementation, and no active writer owns the checkout. When a dirty invoking tree
  contains unrelated edits, create a uniquely named clean delivery checkout from the verified
  planning commit using the existing Git worktree contract. Invoke the direct executor with that
  absolute checkout as `--cwd`; never launch from the dirty tree and wait for WT-1 to reject it.
  If the scoped planning commit cannot be isolated or ownership is ambiguous, stop with the precise
  blocker. Keep unrelated changes intact.
- Apply managed GTD admission and select one owner. For direct execution verify the configured
  coding executor (standard tier, or the tiers in `agent.routing.implement` when enabled) is enabled and supports filesystem writes and subprocess execution. Record the
  executor identity, checkout, branch, base SHA, frontier and admission evidence before dispatch.
- Recheck ownership and checkout/base identity after a retry, before any new writer. Gate contention
  is an environmental wait: use the existing quality gate lock and recorded holder; do not repair
  production code, start overlapping gates or bypass the lock to recover it.

## Delivery report

Write `.spur/run/<idea-run-id>-delivery-report.json` atomically beside the existing Markdown handoff.
Refresh it before dispatch, on every terminal child outcome, and after integrated proof, verification,
landing and final certification. The invoking controller owns this record even when another executor
does the implementation. Use this shape (unknown or unavailable measurements are JSON `null`):

```json
{
  "schemaVersion": 1,
  "ideaRunId": "<idea run id>",
  "status": "in-progress|planning-only|complete|blocked|failed|cancelled",
  "featureIds": [],
  "preflight": { "status": "PASS|FAIL|N/A", "owner": null, "checkout": null, "branch": null, "baseSha": null, "evidence": [] },
  "tasks": [{ "wbs": "<wbs>", "executor": null, "model": null, "runId": null, "status": "todo", "verdict": null, "receipt": null }],
  "stages": [{ "name": "<phase>", "executor": null, "model": null, "workMs": null, "waitMs": null, "tokens": null, "evidence": [] }],
  "integratedProofs": [{ "acIds": [], "command": null, "tree": null, "status": "PASS|FAIL|BLOCKED|N/A", "artifact": null }],
  "gateReceipts": [{ "path": "<receipt>", "status": "PASS|FAIL|BLOCKED", "reusedFrom": null }],
  "repairs": [],
  "retainedWorktrees": [],
  "finalCommit": null,
  "shippable": null
}
```

Use actual observed runner/trace and receipt identities for executor and model, and measured engine
stage timings or `spur history timeline --json` for the owning host segment. Host and child
measurements can overlap; keep them separately attributed and do not sum them into invented totals.
Use the task verdict and feature strict-check output for certification. Before reporting `complete`,
check the JSON parses, run ID and frozen WBS inventory match, all required task verdicts and integrated
proofs are PASS (or justified N/A for proofs), all required features are shippable, and `finalCommit`
matches the verified landed contents. For planning-only, failed, blocked or cancelled runs retain the
actual state and missing evidence. Render the operator summary from the report, including the
executor per task, meaningful timings, receipt paths, repairs, retained worktrees and the final verdict.

## Managed GTD admission

- In `spur projects list --fleet --json`, match the canonical repository root to
  `projects[].path`. Require `running`, `fleet.enabled`, persisted
  `strategy.strategy` equal to `gtd`, and `orchestrator.state` equal to `bound-online`.
- Read the matched project's `.spur/config.yaml` for the declared
  `agent.fleet.strategy` and `agent.fleet.maxWriters`. Require `gtd` and a positive
  writer cap. The registry's resolved roster omits these declaration fields.
- Use the same row's `fleet.members` and effective executor configuration to
  confirm each eligible writer resolves to the coding tier: standard, or with `agent.routing`
  enabled the `implement` tier for the task's complexity. For an assigned task,
  check the exact enabled member by instance ID. Otherwise check enabled members
  with the coder role or no role. Require at least one candidate and require each
  candidate to be write-capable and resolve to that tier.
