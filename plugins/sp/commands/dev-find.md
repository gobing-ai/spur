---
description: "Find things — one routing command for four lenses: conflict (authority-aware semantic audit across source, tasks, features and authority docs), issue (daily or ad-hoc history-anatomy diagnostic report over imported history), next (prompt-first feature frontier prioritizer — which feature to work on now), way (Wayfinder — chart a multi-session investigation map, always inside an isolated git worktree + branch). Triggers: find conflict, conflict audit, semantic conflict, authority mismatch, stale projection, find historical issues, post-mortem, performance analysis, history-anatomy, run the daily report, ad-hoc diagnosis, find next, which feature, feature ranking, frontier priority, what should I work on, wayfind, chart a course, multi-session investigation."
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[--lens <conflict|issue|next|way>] [conflict: --tasks <selector> | --feature <id>[,<id>] | --scope <path>[,<path>] --pillar <source|tasks|features|authority|all> --mode <adaptive|full> --resolve] [issue: [<focus>] --mode <daily|ad-hoc> --date <YYYY-MM-DD> --since <RFC3339> --until <RFC3339> --recompute --output <path>] [next: --task [<feature-id>]] [way: <idea> | <feature-id> [<wbs>]] [--agent <inline|auto|name>] [--auto] [--json] [--worktree [<name>]] [--wrap]"
allowed-tools: ["Bash", "Read", "Write", "Grep", "Glob", "Edit", "Skill", "AskUserQuestion"]
---

# Dev Find

Pick a lens, get one answer. This command only routes; each lens skill owns its flags and behavior.

| Lens | Answers | Skill |
| --- | --- | --- |
| `next` (default) | Which feature should I work on now? | `sp:next-feature` |
| `conflict` | Where do code, tasks, features and authority docs disagree? | `sp:conflict-finding` |
| `issue` | What went wrong (or slow) in recent agent history? | `sp:history-anatomy` |
| `way` | How do I get to a foggy destination? Charts a map, or resolves one ticket, in a worktree. | `sp:wayfinder` |

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--lens` `<conflict\|issue\|next\|way>` | The lens to run. An unknown or missing value prints the lens table and stops. | next |
| `--tasks` `<selector>` | Conflict: seed the audit with tasks (comma WBS list or `feature:<id>`; status pseudo-lists and `ready` are refused). | — |
| `--feature` `<id>[,<id>]` | Conflict: seed the audit with these features and their tasks. | — |
| `--scope` `<path>[,<path>]` | Conflict: seed the audit with the tracked files under these paths. At most one of `--tasks`/`--feature`/`--scope`; none audits the whole project. | — |
| `--pillar` `<source\|tasks\|features\|authority\|all>` | Conflict: limit the audit to one pillar. | all |
| `--mode` `<adaptive\|full>` | Conflict: `adaptive` reuses fresh indexed context, `full` forces a cold scan. (The issue lens has its own `--mode <daily\|ad-hoc>`.) | adaptive |
| `--resolve` | Conflict: propose repairs and apply the confirmed ones through their owners. Without it the audit is read-only. | off |
| `<focus>` | Issue: topic or area the report focuses on. | — |
| `--mode` `<daily\|ad-hoc>` | Issue: select the daily local-day or bounded ad-hoc history-anatomy contract. | daily |
| `--date` `<YYYY-MM-DD>` | Issue: report day. | today |
| `--since` `<RFC3339>` | Issue: window start. | — |
| `--until` `<RFC3339>` | Issue: window end. | — |
| `--recompute` | Issue: ignore the cache and recompute. | off |
| `--output` `<path>` | Issue: write the report here. | managed report path |
| `--task` `[<feature-id>]` | Next: after confirmation, plan the rank-1 (or named) feature into tasks. | off |
| `<idea>` | Way: the foggy destination to chart. | — |
| `<feature-id>` | Way: an existing map to extend, or to resolve a ticket in. | — |
| `<wbs>` | Way: resolve this one ticket instead of charting. | — |
| `--worktree` `[<name>]` | Way: reuse this worktree; omitted creates one (way always runs in a worktree). | create |
| `--wrap` | Way: run `/sp:dev-wrap` on the resolved ticket before landing. | off |
| `--agent` `<inline\|auto\|name>` | Who runs the model-bearing stages; the lens skill resolves it. | omit |
| `--auto` | Skip the lens's objective confirmations (conflict: pre-approves eligible repairs; requires `--resolve`). | off |
| `--json` | Emit the lens result as JSON where supported. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```text
/sp:dev-find                                       # next: rank the feature frontier
/sp:dev-find --task                                # next: then plan the top feature into tasks
/sp:dev-find --lens conflict --scope apps          # read-only audit of apps/
/sp:dev-find --lens conflict --feature H11 --resolve
/sp:dev-find --lens issue --date 2026-11-26
/sp:dev-find --lens way "why do batch runs stall?"
/sp:dev-find --lens way <feature-id> <wbs>         # resolve one ticket of that map
```

## Implementation

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- Resolve the lens from `--lens <value>` (anywhere in the arguments; `next` when absent) and remove the
  flag and its value. Pass everything else through **verbatim** as `$ARGS_WITHOUT_LENS`; never rewrite,
  default or validate lens flags here.
- An unknown `--lens` value (or `--lens` with no value) prints the lens table and stops: no dispatch, no side effect.
- Dispatch:
  - `next` → `Skill(skill="sp:next-feature", args="$ARGS_WITHOUT_LENS")`
  - `conflict` → `Skill(skill="sp:conflict-finding", args="$ARGS_WITHOUT_LENS")`
  - `issue` → `Skill(skill="sp:history-anatomy", args="$ARGS_WITHOUT_LENS")`
  - `way` → the worktree preamble below.
- **`way` preamble:**
  - Worktree lifecycle: [execution-batch.md § Worktree isolation](../skills/spur-dev/references/execution-batch.md#worktree-isolation---worktree-name) — every host call pins the execution tree per its per-call tree-pin rule.
  - Inside the worktree: `Skill(skill="sp:wayfinder", args="$ARGS_WITHOUT_LENS")` — the skill owns charting, ticket resolution, fog graduation and the one-ticket-per-session rule.
  - `--wrap` (work mode): `/sp:dev-wrap <wbs> [--agent <value>]` inside the worktree before WT-3b.

For `conflict` and `way` investigations that span sessions, follow the shared
[investigation continuation contract](../skills/spur-dev/references/investigation-continuation.md)
through the selected lens; the `issue` lens remains owned by `sp:history-anatomy`.
