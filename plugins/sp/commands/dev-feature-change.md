---
description: "Restructure the feature tree from a mapping file — dry-run then apply via spur feature move / task feature_id edges / root docs/*.md reference rewrites (CLI-gated; no raw Write on docs/features or docs/tasks). Triggers: feature restructure, feature tree move, reparent features, apply mapping file"
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[--map <path>] [--dry-run] [--apply] [--limit <old-id>] [--wave <1|2|3|all>] [--yes]"
allowed-tools: ["Bash", "Read", "Edit", "AskUserQuestion", "Skill"]
---

# Dev Feature Change

CLI-gated feature-tree restructure orchestrator. Executes dispositions from a mapping file; does not invent hierarchy.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--map` `<path>` | Feature-restructure mapping file. | configured |
| `--dry-run` | Plan only; persist evidence without changing corpus or authority docs. | off |
| `--apply` | Apply the planned restructure. | off |
| `--limit` `<old-id>` | Restrict to a single old feature id. | omitted |
| `--wave` `<1\|2\|3\|all>` | Migration wave to execute. | all |
| `--yes` | Skip confirmation prompts. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```
/sp:dev-feature-change [--map <path>] [--dry-run] [--apply] [--limit <old-id>] [--wave <1|2|3|all>] [--yes]
```

## Implementation

**Preconditions**

1. Load hierarchy rules: `Skill(skill="sp:spur-cli")` → `references/features/hierarchy-mece.md`. Refuse `merge-into` or new root letters unless the map + operator explicitly allow.
2. Mapping file must exist (default `docs/plans/feature-tree-restructure-map.md`).
3. Prefer a clean working tree / dedicated branch for apply.

**Parse map**

- Read `--map`. Collect rows where disposition is not `keep` (typically `reparent-under:<parent>`).
- Filter by `--limit` / `--wave` if set.
- Wave membership comes from the map itself (its wave column/section is the SSOT). Never hard-code letter sets here — the tree moves under the command and literals go stale.

**Dry-run the entire selected wave**

Persist the ordered selected reparent rows in a temporary JSON plan file under `.spur/run/`, as
an array of `{ "id": "<old-id>", "parent": "<new-parent-id>" }` objects. Explicitly authorized
top-level moves use `parent: null`. Invoke the existing service once:

```bash
spur feature move --plan <plan-file> --dry-run --json
```

The feature service allocates all child slots and validates the complete wave under one allocation
lock. It rejects duplicate or overlapping source subtrees and a destination inside any moving
subtree; split such a plan into separately reviewed waves. Original IDs stay reserved throughout
the wave, so moves that require reusing a freed slot also need separate waves. On refusal, report
the precise error and stop before mutation. Never predict new IDs in the model session.

The dry-run report is the only apply plan. Retain the returned `sourceDigest`, `planDigest`,
complete `mapping` and `taskEdges`, including descendant IDs and every linked WBS. Display the
blast radius before confirmation. Apply the same ordered file and original `planDigest` only.
The service recomputes and checks the entire plan under the same lock before writing any row;
if stale, stop with `STALE_PLAN` and request a fresh reviewed dry-run. All cascades share the
service's existing rollback boundary.

**Root docs/\*.md references (high-confidence only)**

Scan only `docs/*.md` (docs root, not nested folders). For single-letter feature ids, **do not** use bare `\\bX\\b`. Prefer:

- `feature <id>` / `feature <id>,` / `(feature <id>`
- Feature file basename stems from INDEX
- Markdown links to `./<id>_…md`

Skip pure English uses of the letter. Do **not** rewrite `docs/features/`, `docs/tasks*/`, `plugins/`, `apps/`, `AGENTS.md` in v1.

Print blast-radius table: old_id | disposition | predicted new_id | tasks | docs hits.

Stop if only dry-run (or neither flag — treat as dry-run).

**Confirm apply**

Unless `--yes`, use `AskUserQuestion` (or explicit operator “apply”) with the blast-radius report. Abort on no.

**Apply (CLI only)**

Forbidden: raw Write/Edit of feature or task corpus to change IDs. Required: harness CLI.

Apply the complete reviewed wave in one call:

```bash
spur feature move --plan <plan-file> --expected-digest <planDigest> --json
```

After all moves (or per wave):

```bash
spur feature refresh --all --json
spur feature check --json
```

Apply only the pre-reviewed high-confidence root-doc reference changes using the actual returned
mapping. Preserve historical ADR text and unrelated content. Report any ambiguous references for
manual resolution. The backend's feature/task cascade and root-doc evidence remain separately
visible if a root-doc edit fails.

Task edges: `feature move` rewrites `feature_id` across all configured task folders. Confirm each
listed `taskEdges` WBS via `spur task show <wbs> --json` and compare its actual feature ID to `to`.
Any mismatch is a failed wave requiring recovery, with the recorded plan and actual evidence retained.

**Report**

Emit the plan digest, applied mapping, CLI exit codes, check summary, docs files touched, residual
skips, free-digit preflight result, and the exact reason for any `STALE_PLAN` rejection.

**merge-into (v1)**

Dry-run may print a manual absorb protocol. Apply **skips** automatic body-merge.

**Stretch (not required for v1)**

`--json-out` dry-run report · reverse mapping rollback · `--docs-glob` override (default remains root `docs/*.md`).

**Related**

Map feature F31 · mapping SSOT `docs/plans/feature-tree-restructure-map.md` · hierarchy-mece.md · `spur feature move|refresh|check` · `spur task update --feature`
