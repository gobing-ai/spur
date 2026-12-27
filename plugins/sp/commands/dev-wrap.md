---
description: Wrap up a single completed task — learnings, metrics, doc-sync, optional branch cleanup
requires: [cli:spur, local-fs]
role: coder
argument-hint: "[<wbs>] [--all] [--tasks <selector>] [--since <iso>] [--feature <id>[,<id>]] [--status <s>] [--agent <inline|auto|name>] [--auto] [--merge] [--dry-run] | --worktree <path> [--dry-run]"
allowed-tools: ["Bash", "Read", "AskUserQuestion"]
---

# Dev Wrap

Wraps the **wrapup-pipeline.yaml** workflow.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<wbs>` | Task WBS to wrap. Exclusive with `--all`. | required unless `--all` |
| `--all` | Batch scope: wrap every completed task in the resolved set (the former `/sp:dev-wrap --all`). Exclusive with `<wbs>`. | off |
| `--tasks <selector>` | Explicit comma-separated WBS set, or `feature:<id>[,<id>]`; wins over `--feature`. Requires `--all`. | — |
| `--since` `<iso>` | Batch filter: tasks completed since this instant. Requires `--all`. | — |
| `--feature` `<id>[,<id>]` | Batch filter by comma-separated feature IDs (union). Requires `--all`. | omitted |
| `--status` `<s>` | Batch filter by task status. Requires `--all`. | — |
| `--agent` `<inline\|auto\|name>` | Who runs the wrap's model-bearing steps. Wrap is workflow-backed (headless): `omit` and `--agent inline` resolve identically per task 0687 — tier substitution under objective trigger 3 (durable auditable run record required) with a warning naming the substituted executor; `auto` tier-resolves an executor; a name pins that executor into `vars.agent`. | inline |
| `--auto` | Skip objective HITL gates. | off |
| `--worktree <path>` | Recover local landing for one retained, successfully wrapped run. Exclusive with task selectors and workflow flags except `--dry-run`. | off |
| `--merge` | Merge the wrap branch. | off |
| `--dry-run` | Validate and walk transitions without executing actions. Conditional states therefore resolve to their declared failure edges (their guard files are never written), so a render ending in `failed` is **not** a run failure — it reports "this state's route cannot be decided without running it". Use a real run to preview a route. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-wrap [<wbs> | --all [--tasks <selector>] [--feature <id>[,<id>]]] [--agent <inline|auto|name>] [--auto] [--merge] [--dry-run]

## Implementation

**Retained worktree landing**

For `dev-run` markers check delivery mode first. A PR run resumes publication in
[Step 7 — Landing](../skills/spur-dev/references/execution-batch-report.md#step-7--landing)
through its original controller. Refuse local integration for that mode. After local integration
require the same persistence checks from Step 7 before removing a retained checkout.

`/sp:dev-wrap --worktree <path> [--dry-run]` resumes the Git landing step only. Require an explicit path. Reject a bare flag before any Git mutation.
Resolve the path via `git worktree list --porcelain`. For a missing path, inspect any recorded landing receipt and refs. Report already landed only with matching evidence. Match the run marker, recorded base
and branch, successful task receipts and wrap result. Refuse ambiguous ownership, an
unfinished pipeline, dirty retained worktree or an in-progress Git operation. With
`--dry-run`, report refs, tips, status, ancestry and proposed operations and stop.

Inspect the base worktree including staged and untracked files. For dirty base, show the
exact paths and request authorization before committing them. Recheck status before acting.
If the retained tip is already reachable, proceed to cleanup. Otherwise FF-merge when
possible. For diverged history, test a normal merge in a temporary worktree at the observed
base tip, run the integrated gate there, then FF the clean base to the tested merge only
if its tip still matches. A conflict, failing gate or changed base retains both original
refs and reports the recovery path. Verify ancestry and recheck the retained tip and clean
status immediately before cleanup. With deletion authorized, use ordinary
`git worktree remove` and `git branch -d`. Record the resulting base SHA and any retained
paths. Never force cleanup or push. A retry reconciles the actual refs before each step.

**Task wrap**

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- **Batch scope (`--all`, task 1390):** `--all` selects the former `dev-wrap --all` set (no `<wbs>`), and the
  same workflow runs over it — the batch and single-task forms are one implementation (`wrapup-pipeline.yaml`
  takes the resolved task set). `--all` and `<wbs>` are mutually exclusive; `--since`/`--status` narrow the
  batch set. Resolve `--tasks` or the `--feature` union once, validate every selected feature exists before resolving tasks, validate and deduplicate WBS, and pass the JSON-encoded task list into the workflow.
- A current wrap receipt skips repeated doc-sync and metrics on the same task set, tree, verdicts and learnings. Changed inputs run normal drift detection. The drift probe augments the Solution map with captured/committed Git paths; only the owning documents should change. The learning capture consolidates existing lessons and exact repeat blocks are not appended.
- Task wrap stays **workflow-backed** — `spur workflow run wrapup-pipeline.yaml` is the only implementation; there is no inline wrap driver.
- Resolve the executor **before** launching the workflow:
  - `--agent <name>` → pass the name unchanged into `vars.agent`.
  - `--agent auto` → tier-resolve a concrete executor first, then merge it into `vars.agent`.
  - omit and explicit `--agent inline` resolve identically (task 0687): tier substitution plus one warning naming the resolved executor (headless surface).
- Emit a pre-dispatch notice naming the override before `spur workflow run`, exactly:
  `execution surface: subprocess`, `reason: trigger 3 — durable auditable run record required`, `requested agent: inline|auto|<name>` (explicit `inline` substitutes tier resolution and warns), `executor: <substituted-name>|<resolved-name>`.
- The wrap workflow still creates its durable run record (task_run_links / trace) — the notice reports the override, it does not change the workflow.

```bash
AGENT=… # omit≡inline → tier-substituted executor + warning; auto tier-resolved; <name> unchanged
echo "execution surface: subprocess; reason: trigger 3 — durable auditable run record required; requested agent: <inline|auto|name>; executor: $AGENT"
VARS=$(jq -nc --arg tasks "[\"$WBS\"]" --arg agent "$AGENT" --arg profile "$PROFILE" --arg merge "$MERGE" \
  '{tasks:$tasks, agent:$agent, profile:$profile, merge:$merge}')
spur workflow run wrapup-pipeline.yaml --vars "$VARS" [--dry-run]
```

The executor resolution is described in the bullets above; the snippet's `AGENT` variable carries
the resolved name (omit ≡ explicit `inline`; both tier-substitute with a warning).
