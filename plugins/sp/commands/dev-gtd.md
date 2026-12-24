---
description: Sweep unfinished kicked-off features and tasks (or all pending work with --all) to done through fleet GTD or direct closeout
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[--all] [--feature <id>[,<id>]] [--tasks <selector>] [--status <s>[,<s>]] [--dry-run] [--auto] [--agent <inline|auto|name|fleet>] [--max-items <n>]"
allowed-tools: ["Bash", "Read", "Write", "Edit", "AskUserQuestion"]
---

# Dev GTD

Fleet-aware GTD sweep and closeout controller (兜底机制) for unfinished features and tasks. Composes
`spur` corpus/fleet verbs with `/sp:dev-refine`, `/sp:dev-run`, `/sp:dev-verify`, and `/sp:dev-wrap`
under the single-owner rule — see [gtd-sweep.md](../skills/spur-dev/references/gtd-sweep.md) for the
full contract.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--all` | Widen the sweep from kicked-off unfinished work to all non-terminal pending features and tasks (`backlog`, `active`, `verifying`, `todo`, `wip`, `testing`). | off (kicked-off only) |
| `--feature` `<id>[,<id>]` | Drive every unfinished task linked to the named feature(s), `backlog` included, then close each feature once none remain (works even if a named feature is still `backlog`). | omitted |
| `--tasks` `<selector>` | Restrict the sweep to an explicit task selector (comma WBS list, `feature:<id>`, status pseudo-list, or `ready`). | omitted |
| `--status` `<s>[,<s>]` | Intersect the resolved set by canonical task or feature status (`backlog`, `todo`, `wip`, `testing`, `active`, `verifying`, `blocked`). | omitted |
| `--dry-run` | Classify the sweep inventory and print the planned actions and holds without mutating corpus, tags, or worktrees. | off |
| `--auto` | Skip objective HITL confirmations and continue past held items (`--keep-going`); taste gates, `blocked`, `outcome-unknown`, and merge conflicts still pause/hold. | off |
| `--agent` `<inline\|auto\|name\|fleet>` | Override execution dispatch surface; omitted selects managed fleet GTD when online and eligible, otherwise direct standard-tier dispatch. | omit |
| `--max-items` `<n>` | Maximum actionable items to process in this invocation; remaining items stay in the resumable job-dump handoff. | 5 (10 with `--all`; all linked tasks with `--feature`) |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-gtd [--all] [--feature <id>[,<id>]] [--tasks <selector>] [--status <s>[,<s>]] [--dry-run] [--auto] [--agent <inline|auto|name|fleet>] [--max-items <n>]

## Implementation

- Apply and forward the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- Follow [gtd-sweep.md](../skills/spur-dev/references/gtd-sweep.md) end to end:

1. **Discover & freeze scope** via `spur feature list --json`, `spur task list --json`,
   `spur projects list --fleet --json`, and `git worktree list --porcelain`. Apply default
   kicked-off selection (or `--all` domain widening), intersect explicit `--feature` / `--tasks` /
   `--status` filters, and sort closest-to-done first (`verifying` features → `testing` tasks →
   `wip` tasks → ready `todo` tasks → `--all` / `--feature` backlog).
2. **`--dry-run` gate:** print the classified sweep table (bucket, ID, status, planned action, or
   hold reason) plus what keeps each in-scope feature open, and exit without writing.
3. **Persist handoff:** write `.spur/run/gtd-sweep-<YYYYMMDD-HHMMSS>.md` before the first dispatch
   and update it after every terminal result so `/sp:dev-job-continue` can resume cleanly.
4. **Drive each bucket up to `--max-items`:**
   - Hold `blocked`, `outcome-unknown`, and merge-conflict worktrees without forcing through.
   - Close `verifying` features via wrap check + `spur feature check <id> --verify --json` +
     `spur feature sync <id> --json`.
   - Close `testing` tasks via reconciled landing + `/sp:dev-verify <wbs> --auto --agent inline --force --focus all --fix all` + `spur task record` + `done` readback.
   - Resume `wip` tasks after reconciling prior attempts/worktrees (`/sp:dev-run <wbs> --continue`
     or observe active fleet run).
   - Prepare and dispatch ready `todo` (and `--all` / `--feature` `backlog`) tasks under the single-owner rule:
     enroll with `fleet:auto` when managed GTD is online and eligible, otherwise direct
     `/sp:dev-run <wbs> --auto --worktree --wrap`.
   - After each task finishes, close its parent feature in the same sweep if no unfinished linked
     task remains. A feature never closes ahead of its tasks.
5. **Final gate & summary:** if code landed, run the project quality gate on the integrated base
   and report **Closed**, **Advanced / Enrolled**, **Held**, **Remaining** (with the handoff
   resume path), and **Closure blockers** (per open feature: unfinished tasks, reasons, next command).
