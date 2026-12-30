---
name: execution-batch-report
description: "Batch end of the driver loop (task 1128 split): the Step 5 structured Batch Report template, the zero-task rule, the worktree evidence-persistence contract, and Step 6 Batch wrap (--wrap/--next) including the guarded close-out commit. Read it when Step 5 runs; the loop itself stays in execution-batch.md."
see_also:
  - execution-batch
  - execution-workflow
---

# Batch report and batch wrap

Read at Step 5 and once at batch end (task 1128 R1).

## Step 5 — Batch report (R5.2)

The report file exists from § 2.5 onward (`**Verdict:** running`) and is rewritten after every task, so a
killed session can resume. When the batch finishes — clean (all `done`), halted (default failure policy), parked (`paused`:
one or more tasks sit on an operator question (escalate, 0933) or an approval gate), or aborted
(cycle / unknown selector) — emit a structured report. The report is the orchestrator's sole
output; it does not mutate the corpus (the pipeline's `done` state already recorded per-task
results). A `paused` task is non-terminal — the report marks it `paused` (never `done`) and names
the resume command. Unless `--no-summary`, follow it with the measured
[execution summary](dev-operations.md#execution-summary): each attempted run's own `summaryFile`, then the
batch roll-up below.

Under `--auto` the report's mode field reads `Mode: --auto (keep-going)`, and `--auto` implies `--keep-going`:
an unattended batch never stops for a human (1318 R1). For an `--agent auto` or
`--agent <name>` batch, print the header `Executor pin: <name> (from <wbs>|--agent)` and fill the
per-task `Executor` column with the pinned executor, or `A → B (failed-agent)` for a run that was
re-dispatched once on a new executor (1318 R2–R4). When `agent.routing` is enabled there is no batch pin:
print `Executor pin: none (agent.routing)` and list each task's stage executors (`implement: A · review: B`)
from its trace. Leave that line and column out for host-inline
runs, which have no executor to pin.

```
## Batch Report — <selector>

**Selector:** <value>
**Plan:** <n> tasks (ordered: <wbs-list>) · <m> blocked · <p> not-attempted
**Mode:** stop-the-batch | --keep-going | --auto (keep-going)
**Executor pin:** <name> (from <wbs>|--agent)   ← `--agent auto`/`--agent <name>` runs only
**Verdict:** running | clean | halted | aborted
**Resume:** `/sp:dev-run --all <original flags> --continue`   ← while running, paused or halted
**Operator answers:** <question → answer, tasks covered> · **Assumptions:** <wbs: choice>   ← omit when none
**Landing:** <pending | landed | pr-open | blocked | not-applicable> · <base, tip, proof or blocker>

| WBS | Status | Executor | Reason |
|-----|--------|----------|--------|
| 0040 | done | claude | — |
| 0042 | failed | codex-a → codex-b (failed-agent) | verify verdict PARTIAL (see .spur/run/0042-verdict.json) |
| 0050 | not-attempted | — | batch halted after 0042 (stop-the-batch) |
| 0051 | skipped | — | dependency 0040 failed (--keep-going) |
| 0060 | blocked | — | unmet out-of-set dep: 0099 is wip |

**Next:** <one-line action — pick up halted run / resolve 0099 / all green, feature H1 complete>

**Excluded from wrap** (only under `--wrap`/`--next`, when some batch tasks are not `done`):

```
| WBS | Status | Recovery |
|-----|--------|--------|
| 0042 | failed | /sp:dev-run 0042 |
| 0050 | not-attempted | /sp:dev-next 0050 |
```

Every excluded task uses the next-router A-row command for its status (task 0952 R2).

The per-task outcome vocabulary: `done` | `failed` | `blocked` | `skipped` | `not-attempted`,
plus the resume-only `recheck` (stale/mismatched evidence — pipeline re-run), `not-admitted`
(post-freeze selector match, never executed — task 0919 BC-1/BC-2), and the parallel-only
`integration-conflict` (rebase conflict retained for manual integration — task 0931 R4,
[§ Parallel isolation](#parallel-isolation---schedule-parallel)).
The batch verdict: `clean` (all attempted tasks `done`) | `halted` (a failure stopped the batch) |
`aborted` (cycle or selector error before any run).

**Zero-task rule (task 0701 R7b).** A selector that resolves to an **empty set after the status
filter** is an `aborted` verdict (`aborted (empty set after filter)`), matching dev-operations.md
§5a. Under `--worktree`, **WT-2 is skipped entirely**: no worktree is cut and no WT-3 marker is
written for a batch with nothing to run. The early-exit report carries zero per-task rows,
`Steps: 0 derived, 0 executed`, and the `aborted` verdict; no WT-3b commit step and no WT-4/WT-5
terminal action runs. A contract test pins this
(`plugins/sp/tests/dogfood-testing/execution-batch-contract.test.ts`).

**Evidence persistence (worktree batches — task 0720 R3).** Copy-out is mandatory.
A worktree batch's Step 5 report, verdict artifacts, and the batch's own
`.spur/run` records live in the worktree while the batch runs — exactly the tree
create-mode WT-4 deletes. Before any WT-4 removal, persist them into the **invoking** tree, which
survives removal:

- Write the emitted batch report to `.spur/run/worktree-<marker-id>-batch-report.md`.
- Copy each attempted task's `.spur/run/<wbs>-verdict.json` from the worktree to
  `.spur/run/worktree-<marker-id>-verdicts/<wbs>-verdict.json`.
- Make the report's per-task verdict references use those persisted invoking-tree paths, not the
  worktree-local paths that removal deletes.

Evidence persistence precedes destructive cleanup: a persistence failure (unreadable verdict file,
disk-full, missing directory) routes to **WT-5** — the worktree and branch are retained so a green
batch can never destroy its own evidence. Reuse mode retains its operator-owned tree but still
persists the Step 5 report under the invoking tree; the reused tree's `.spur/run/` remains the live
copy while that tree lives on. The per-run provenance — the worktree DB's run/action rows and the
`.spur/memory/runs/<runId>.md` + `.state.json` records — is persisted mechanically by WT-4a's
`spur workflow persist-out --from <worktree> [--task-file <merged-task>]...` call,
not by hand.

**Stage records are worktree-local too (0948 R9, E7 Finding 5; persisted by 0975 R1).** Each task's
own per-stage run record (`.spur/memory/runs/<runId>.md` + `.state.json`) and the worktree DB's run rows are
written inside the worktree and **are removed with it** in create mode — the E7 batch lost exactly
this evidence. Copying them out is no longer a manual audit-time duty: WT-4a (Step 7 below) runs `spur workflow persist-out --from "$WT_PATH"` **before** WT-4b holder cleanup,
which copies the run/action/phase/transition/workflow-state rows and both record files into the
invoking tree.

**Cited evidence rides the same call (0984 R1/R2).** The driver forwards each merged task file with
repeatable `--task-file <path>` (paths resolved in the invoking tree after the FF merge, e.g.
`spur task show <wbs> --json` → `.filePath`), and persist-out then copies/verifies every literal
`.spur/run/<file>` that file cites — WBS verdicts, check receipts, test-gate logs, run-ID records —
so a merged task file never anchors a path that died with the tree. Abbreviated references
(`fadca099-…`, `run-*-ac87.log`, `{batch-report.md,…}`) are not literal files and carry no
obligation; neither do root-qualified paths (`knowledge-kit/.spur/run/…`, `/abs/.spur/run/…`),
which cite another project's evidence — cite foreign run artifacts that way, never bare. A citation missing in BOTH trees, a divergent cited file (never overwritten — reconcile
by hand), an unreadable task file, or more than 64 distinct cited files fails the pass → WT-5.

**Durable planes ride it too (E71).** Persist-out copies canonical task verdicts, feature run/latest receipts, nested run artifacts and owned sessions before teardown. Artifact and task-run-link rows are exported with run rows, and stored path references are redirected to the invoking tree. Conflicting or unreadable **owned** retained evidence refuses teardown. A divergent copy of evidence a forwarded task does **not** own (its WBS is not a forwarded task's and its receipt `runId` is not a worktree run row) is `foreign-divergent` (1139 R5): it is skipped, reported as `evidenceSkipped[{name, reason:'foreign-divergent', newer:'invoking'|'worktree'}]`, and the invoking-tree copy is never overwritten — another task's newer verdict can no longer block this batch's teardown. A divergent **owned** file still fails with `durable evidence conflicts`. `spur workflow persist-check` accepts the same foreign-divergent set from the success JSON and does not recompute it.

**Owned evidence rides it too (1012).** With at least one `--task-file`, persist-out also treats as
copy obligations the worktree's `.spur/run/` direct children named `<wbs>-…` (the WBS is each
forwarded task file's leading four digits before `_`) or `<runId>-…` (every run row in the worktree
DB, whichever task it ran) — `<wbs>-verdict.json`, check receipts, route reasons — whether or not
the task file cites them. They join the cited set: same copy / byte-identical no-op /
divergent-refuse handling. The 64-file cap bounds citations alone; owned names are bounded per
owner (each `<wbs>-` / `<runId>-` prefix gets its own 64-file budget, task 1034), so the bound
scales with the batch and one runaway owner refuses by name before any write. `<runId>.md` /
`<runId>.state.json` stay with the record copy (a conflict is reported and the delegate refuses teardown). Files
matching neither a citation nor an ownership prefix are left behind. An absent worktree `.spur/run/`
means nothing is owned; any other listing failure (not a directory, permission denied) fails the
pass before the invoking tree is written → WT-5. Without `--task-file` nothing is enumerated.

The shapes are pinned (task 0975 R1; `record-missing`, citation behavior per 0984; `evidenceSkipped` per 1139 R5): idempotent on re-persist;
success exits 0 printing
`{"ok":true,"persisted":<n>,"skipped":[{"id":<run-id>,"reason":"id-exists"|"external-key-conflict"|"record-conflict:<file>"|"record-missing:<file>"|"cited-directory:<name>"|"cited-symlink:<name>"|"cited-non-file:<name>"}],"evidenceSkipped":[{"name":<file>,"reason":"foreign-divergent","newer":"invoking"|"worktree"}]}`
(`evidenceSkipped` is omitted when empty; the same object is written to `<invoking-tree>/.spur/run/persist-out.json` for `spur workflow persist-check` to read)
— an `external-key-conflict` skip leaves the target run unchanged **and fails the pass (1049)**: the delegate exits 1 printing `{"ok":false,"error":…}` naming the skipped source run ids, because that (workflow, external key) identity already belongs to a different receiving run — the batch was not persisted, so reconcile the source worktree by hand (it stays the provenance owner of record) before any teardown: auditable reconciliation names the original archived DB snapshot and the skipped source run identities, verifies the archive by file hash and by merged-commit ancestry of the source branch, and treats any residual deletion as explicit operator-authorized cleanup under the strict canonical evidence rules above. Task 1149 R1 grades a terminal duplicate lifecycle row (`task-lifecycle`/`feature-lifecycle`) as `external-key-conflict-bookkeeping` (non-fatal), so guarded transitions driven inside the worktree do not block teardown; the receiving lifecycle row is reconciled automatically during persist-out. An `id-exists` replay repairs missing owned artifacts and task links without duplicating them. A
`record-conflict:<file>` never overwrites a divergent invoking-tree record and causes the delegate to exit 1, retaining the worktree. Before reconciling one by hand, check **what** the invoking record is: when the run closed `done` inside a linked worktree the owning tree holds that run's landing obligation (`landing: required branch=… path=… base=…`) — a 3-line record that is *not* a stub of the worktree's stage narrative, so copying the worktree record over it destroys the very obligation a later merge must rewrite. The reconciliation is therefore: discharge the obligation in place (`landing: merged <sha>` or `landing: retained`), and preserve the worktree narrative beside it (e.g. `<runId>.worktree-provenance.md`) rather than in place of it. A
`record-missing:<file>` skip is a known `task-lifecycle`/`feature-lifecycle` row with no record file
at all (its inserted DB row still counts in `persisted` — 0984 R5). Any failure
exits 1 printing `{"ok":false,"error":<message>}` (a worktree DB run id that is not a single safe
filename component is rejected before any target write). A `{"ok":false,"error":"live artifact
consumer"}` refusal means a **non-terminal** run row (`running` / `paused` / `interrupted`) in
EITHER the worktree DB or the invoking tree DB still references a path persist-out would move —
typically an orphaned verification or sync attempt (a `feature-lifecycle` run killed by a command
timeout, a superseded `feature sync`). Settle those rows first — `spur workflow cancel <run-id>`
(or `spur workflow clean --force` in the worktree) on each DB the error names — then re-run
persist-out. `interrupted` rows are deliberately not terminal: an interrupted run stays resumable,
so its artifact references are still live. Any persist-out failure
routes to **WT-5** — worktree and branch retained — the same copy-out-first contract as the
verdict persistence above. After a green persist-out, `spur workflow trace <run-id> --view progress --json` in the
invoking tree shows the merged run `done` with its per-action rows.

**Batch roll-up (1146 R3).** After the last run closes, print one `### Execution summary` block per run
(each from that run's own `summaryFile`, so each window is its own `runs.started_at` → close time), then
the batch roll-up built from the per-run JSON receipts that exist (a run whose close wrote only the Markdown
`n/a` fallback, or no `summaryFile`, is skipped — never fabricated):

```bash
spur workflow summary --rollup <runId>-summary.json --rollup <runId2>-summary.json
```

One row per run carrying that run's own Total, a bold total of the sums, and — when run windows overlap —
a wall-span line from the first start to the last end. No run block reuses a batch-wide window.

## Step 6 — Batch wrap (`--wrap` / `--wrap-pr` / `--next`) (F96 task 0952 R1)

Run **once for the batch**, after the Step 5 report — never per task (dev-operations.md §runall
agrees; the old "per task" flag-row wording in dev-run.md was a contradiction, now fixed).
`--wrap` and `--wrap-pr` are mutually exclusive; passing both is rejected.

The wrap receives only what it would accept:

1. `vars.tasks` = the JSON-encoded array of batch WBS whose terminal status is `done`. A task that
   is `failed`/`blocked`/`skipped`/`not-attempted`/`recheck`/`not-admitted` is **excluded** —
   `wrapup task-resolve` refuses non-done members (`spur task wrapup resolve`), so the driver
   simply stops handing the wrap tasks it would refuse.
2. `vars.feature` = the batch feature **only when every task in the frozen batch is `done` or
   `cancelled`**. Otherwise omit it and print `feature lifecycle not advanced: <n> task(s)
   unfinished` — advancing a feature while some of its batch tasks are unfinished would overstate
   completion. Learnings/metrics capture still happens for the done subset.
3. When the done subset is **empty**, skip the wrap entirely with the reason (e.g. `batch wrap
   skipped: no done tasks`) instead of invoking wrapup-pipeline on an empty set.

**Repo-wide tripwire (1037).** After the doc-sync exits converge, the pipeline's `doc-tripwire` hop
runs the TRUSTED CONFIG ONLY `docTripwireCmd` over the still-uncommitted wrap diff before
metrics-record. The default probes `package.json` for a `test-repo-wide` script and runs
`bun run test-repo-wide` only when it is declared (a no-op in other projects), so the batch driver
passes no extra vars. Batch callers override it like any wrap var (`docTripwireCmd` in `--vars`);
an empty string disables the check while still recording PASS. A FAIL routes the wrap to `failed`
with already-written learnings/docs preserved — fix the flagged working-diff violation and re-run
the wrap. A FAIL caused by pre-existing base-red repo-wide tests that the wrap diff did not touch
is not a working-diff violation: fix the red on the base (or record the wrap as blocked) before
re-running the wrap; the driver never uses the `docTripwireCmd` override to force a PASS over a
red base.

Filtering lives here, in the batch driver — no change to wrapup-pipeline.yaml or `spur task wrapup`;
the wrap's refusal of non-done tasks remains the hard invariant.

**Close-out commit (1129 R2/R5).** In sequential mode the wrap's writes (learnings, metrics,
doc-sync) land in the invoking tree and are committed as ONE close-out commit after the wrap exits.
**Under `--worktree` they land in the EXECUTION tree instead** and ride the branch as its own commit
on `$BRANCH`: Step 6 runs before WT-4, so a close-out commit on the base ref would advance it and
make the batch's own FF-merge impossible (the fresh base tip would no longer be an ancestor of the
batch tip — the step that makes the close-out the report's own contradiction). The close-out commit
is never a point on the base ref.
Stage them through the guard — never a free-form `git add` — so a concurrent writer's file cannot
ride into the close-out commit (incidents `a94f9f431`, `36f274590`). `$RUN_ID` is the id Step 3 fixed before
`spur workflow commit-guard-start` (execution-batch.md § Step 3); an unset id makes the guard exit 1 — fail closed:

```bash
spur workflow commit-guard-check --run "$RUN_ID"      # 1129 R3: a non-empty foreign list goes in the batch report
spur workflow commit-guard-stage --run "$RUN_ID" -- <files the wrap wrote> \
  || { echo "close-out halt: commit-guard refused a path (foreign, unmerged or conflict-marked); nothing committed" >&2; exit 1; }
git commit -m "chore(wrap): <command> <selector> close-out writes"
```

**PR landing (`--wrap-pr`):** Keep the close-out on the execution branch and follow Step 7's PR path.

> **Forbidden:** `git add -A` and `git add .` — here as in every driver commit step. In the
> worktree batch the same rule rides in the WT-3b block above.

## Step 7 — Landing

The invoking controller must finish this step for sequential `dev-run --worktree`, including
inline `--all --auto --agent inline --next --worktree --wrap`. Keep `landing=pending` in the
invoking marker and Step 5 report until reconciled. Record each result in both and print it
even under `--no-summary`. A missing receipt blocks completion. For a dedicated non-worktree `--wrap-pr` branch apply only the PR path after successful wrap.
Skip ordinary non-worktree runs and zero-task runs without a marker. Fleet integrations keep their own queue.

1. Require the frozen batch's full success, applicable gates, successful requested wrap and
   guarded close-out (or verified empty diff). Bind the **post-wrap** execution SHA as `TIP`
   in the marker. A partial batch, pause, failed wrap or uncommitted work retains both paths.
   Copy out the report and verdicts per Step 5 before cleanup.
2. **PR only.** For `--wrap-pr`, push the dedicated branch to origin and use `gh pr create`
   targeting the recorded base. First reconcile an existing PR by repository, head, base and
   SHA. Verify the remote head and PR identity and record `landing=pr-open` with URL and SHA.
   Keep the checkout and branch. Stop here. Missing permissions or failed publication block
   without falling back to local integration.
3. **Local WT-4.** Resolve the recorded paths and branches against `git worktree list --porcelain`.
   Require distinct registered trees in the same repository, matching identity, a verified
   execution commit beyond the start and no Git operation in progress. If the run used a named tree with previous commits, confirm the entire range belongs to the
   requested delivery before merging. Use absolute paths,
   short branch names and full recorded OIDs. Run this Bash block with those bindings:

```bash
set -eu
base() { git -C "${BASE_TREE:?}" "$@"; }
lane() { git -C "${WT_PATH:?}" "$@"; }
test "$(base symbolic-ref --short HEAD)" = "${BASE_REF:?}"
test "$(lane symbolic-ref --short HEAD)" = "${BRANCH:?}"
test "$(lane rev-parse HEAD)" = "${TIP:?}"
test "$TIP" != "${BASE_START:?}"
base merge-base --is-ancestor "$BASE_START" "$TIP"
for tree in "$BASE_TREE" "$WT_PATH"; do
    changes=$(git -C "$tree" status --porcelain --untracked-files=all)
    if test -n "$changes"; then
        printf 'dirty %s\n%s\n' "$tree" "$changes" >&2
        exit 1
    fi
done
current=$(base rev-parse HEAD)
if ! base merge-base --is-ancestor "$TIP" "$current"; then
    if test "$current" != "$BASE_START"; then
        echo "base moved: $BASE_START -> $current; execution $TIP" >&2
        exit 1
    fi
    base merge --ff-only --no-edit --no-overwrite-ignore "$TIP"
fi
base merge-base --is-ancestor "$TIP" "refs/heads/$BASE_REF"
test "$(base symbolic-ref --short HEAD)" = "$BASE_REF"
test "$(lane rev-parse HEAD)" = "$TIP"
base rev-parse "refs/heads/$BASE_REF"
```

4. **Prove and clean up.** Record the verified base SHA and `mergeCommit` before teardown.
   From the invoking checkout run Step 5's `spur workflow persist-out` with every merged task
   file, save its success JSON, then `spur workflow persist-check --from "$WT_PATH" --root "$BASE_TREE" --success-json <file>`
   with the same task files and forwarded run IDs. On either failure report **merged, evidence
   pending**, retain the tree and resume persistence only. Follow the
   [dev-wrap cleanup guards](../../../commands/dev-wrap.md#implementation) for an owned create-mode
   tree. Retain adopted trees. Record `landing=landed` with base ref, before/after SHAs, tip,
   persistence proof and cleanup outcome. Distinguish cleanup pending from an unmerged branch.

If cleanup is authorized, verify the lane still has the same branch, tip and clean status,
then use ordinary `git worktree remove` and `git branch -d` only for this run’s created pair.
If a holder or missing authorization blocks removal, report the retained path and reason.

**WT-5 — operator decision.** On any refusal or missing proof record `landing=blocked`, the
failed step, paths, branch names, recorded and observed SHAs and exact dirty paths. Keep the
branch and tree. Pause even with `--auto`; unattended runs return blocked with these options:

- **Dirty base:** let the operator clean it and retry, request permission for specific paths
  to be committed separately, or retain and stop. Never auto-stash, reset or stage unrelated work.
- **Moved base:** show both tips and whether the tip is already reachable. Offer a fresh checked
  fast-forward if still possible, a tested temporary merge via recovery for divergence, or retain
  and stop. Recheck after the choice. No automatic rebase, force, branch switch or push.
- For a successful local wrap with a clean retained tree show `/sp:dev-wrap --worktree "<path>" --dry-run` and the same
  command without `--dry-run` to recover. For a PR retry only publication after checking the
  existing remote and PR. For incomplete work resume the original run with `--continue`.
