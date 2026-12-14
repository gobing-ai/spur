---
name: spur-cli-features
description: "spur-cli noun reference: operate `spur feature` as the project's feature CLI — author features with hierarchical IDs (DD-14), write acceptance criteria the validator and decomposition both read, drive the feature lifecycle, move subtrees, and keep traceability honest. The intent-and-AC side of the planning layer that the spine orchestrates against."
see_also:
  - spur-cli
---

# spur feature — the feature CLI

## MCP tools → CLI fallback

Prefer the `sp_*` tool when the harness exposes it; otherwise run the CLI verb — the result
shapes match. Mapping SSOT: [mcp-tools.md](mcp-tools.md).

| Tool | CLI fallback |
| --- | --- |
| `sp_feature_check` (MCP) | CLI fallback: `spur feature check [id]` |
| `sp_feature_show` (MCP) | CLI fallback: `spur feature show <id>` |
| `sp_feature_list` (MCP) | CLI fallback: `spur feature list` |
| `sp_feature_create` (MCP) | CLI fallback: `spur feature create <name>` |
| `sp_feature_update` (MCP) | CLI fallback: `spur feature update <id> [status]` |
| `sp_feature_transition` (MCP) | CLI fallback: `spur feature update <id> [status]` |
| `sp_feature_sync` (MCP) | CLI fallback: `spur feature sync [id]` |
| `sp_feature_refresh` (MCP) | CLI fallback: `spur feature refresh` |


`spur feature` is the CLI for the **feature tree** — the markdown feature files that capture intent
(`Goal` / `Scope`) and acceptance criteria, organized by hierarchical IDs (DD-14). Features are the
*why* and *what-done-looks-like*; tasks (see `spur task`) are the *how*.

This is a **companion reference**, not an orchestrator. It documents *what each verb is* and *how
to author features and AC well*. The end-to-end loop that turns a vague intake into a feature, AC,
and a decomposed task batch lives in **`sp:spur-dev`** — do not reimplement that loop here (R3).
When you need to *drive* planning, reach for `sp:spur-dev`; when you need to know *which verb does
what* or *how to write a scenario*, this skill.

## Verb map

<!-- generated:inventory:noun:feature -->
| Verb | Purpose | Key flags |
| --- | --- | --- |
| `advance` | — | `--folder` `--json` `--json-envelope` `--to` |
| `check` | — | `--as` `--cmd` `--fix` `--folder` `--inventory` `--json` `--json-envelope` `--run-id` `--strict` `--verify` |
| `create` | — | `--folder` `--json` `--json-envelope` `--parent` |
| `handoff` | Reads .spur/run/<runId>-idea-{task-batch,batch-create-result,task-order}.json (and the optional -idea-ready.json), applies dependencies, refreshes the roster, checks each task and writes .spur/run/<runId>-idea-handoff.md with one recommended next command. Exit: 0 success; 1 failure (missing ids or inputs, a mapping or CLI error). Flags fall back to the workflow env names: featureId, __runId, spurBin. | `--run-id` `--spur-bin` |
| `list` | — | `--folder` `--json` `--json-envelope` `--priority` `--status` |
| `move` | — | `--dry-run` `--folder` `--json` `--json-envelope` `--parent` |
| `refresh` | Regenerate derived views so feature markdown matches the task graph: • docs/features/INDEX.md (ID-encoded tree) • each feature ## Tasks auto-gen region (WBS / title / status from feature_id edges) Scope is explicit (task 0625 R5a, ADR-051 consent): pass --feature <id> to rewrite one feature, or --all to sweep every feature. A bare invocation refuses to sweep — the all-features rewrite silently touched unrelated features during the A3 run. Does NOT change feature frontmatter status. For lifecycle alignment use `spur feature sync`. Use after task create/link/done when the ## Tasks table is stale. | `--all` `--feature` `--folder` `--json` `--json-envelope` |
| `show` | — | `--folder` `--json` `--json-envelope` |
| `sync` | Derive a feature status proposal from linked task statuses and apply legal hops (e.g. all tasks done → advance toward done; reopened work → reopen the feature). Applies real lifecycle transitions — gates such as dogfood, one-active-goal, and L4 AC readiness may deny a hop. Preview with --dry-run first. Does NOT rewrite INDEX.md or ## Tasks tables. For stale rosters use `spur feature refresh --feature <id>`. | `--all` `--dry-run` `--folder` `--force` `--json` `--json-envelope` |
| `update` | — | `--field` `--folder` `--from-file` `--json` `--json-envelope` `--section` `--value` |
| `verify` | *Plumbing (hidden).* DEPRECATED: use `spur feature check <id> --verify` instead. Retained for one release as an alias. Runs the selected feature-verification definition’s command once (or --cmd) and writes the run-scoped + feature-latest receipts and .spur/run/<runId>-feature-verification.status. Exit: 0 after a completed pass (PASS or FAIL); 1 when the pass could not run. Without --run-id the pass opens and finalizes its own feature-lifecycle run row. Flags fall back to the workflow env names: featureId, __runId. | `--cmd` `--run-id` |
<!-- /generated:inventory:noun:feature -->

**`refresh` vs `sync` (do not conflate):**

| Need | Verb |
| ---- | ---- |
| Stale `## Tasks` roster / INDEX after tasks finished or linked | `refresh` |
| Feature frontmatter `status` should follow task statuses | `sync` (preview with `--dry-run`) |

`refresh` never runs lifecycle gates. `sync` never rewrites the Tasks table — run both when you need both.

Corpus verbs advertise `--json` and `--folder <path>` in the table. The workflow-internal
`verify` and `handoff` verbs accept neither: they write run artifacts and diagnostic stdout.
`verify` exits 0 after a completed PASS or FAIL; inspect its bound receipt/status file.
An execution/usage failure exits nonzero.

## Hierarchical IDs (DD-14)

Feature IDs are positional: a top-level feature is a letter (`H`), a child appends one digit per
level (`H1`, `H2`, then `H21`, `H22`). Rules the CLI enforces — you don't restate them, you let
`create` and `check` apply them:

- One digit per level; **≤ 9 children** per parent (the corpus-derived limit `check` flags as L3).
- The parent of an ID is that ID with its **last character dropped** (`H21` → `H2` → `H`).
- `create --parent H2` takes the **next free digit 1–9** under `H2`; allocation is serialized by
  the create-lock so concurrent creates never collide.

```bash
spur feature create "Planning layer" --parent H      # → H<n>
spur feature create "Task CLI" --parent H1            # → H1<n>
```

`create --json` returns `{ ref: { kind, id, filePath, folder }, content }` — read the id from
`.ref.id`, not a top-level `.id`.

To restructure, use `move` — never hand-edit an ID. `move <id> --parent <new>` re-parents the
subtree and **cascade-renames** every descendant; omit `--parent` to lift it to a top-level group.

**Before create or restructure (judgment, not CLI):** load
[features/hierarchy-mece.md](features/hierarchy-mece.md) — MECE sibling sets, **sparse cautious
roots**, extend-vs-create decision procedure, merge vs reparent, depth/width limits. `/sp:dev-plan`,
`/sp:dev-idea`, and `/sp:dev-feature-change` must follow that checklist so new work prefers an
existing parent over a new letter.

## Editing a feature: status, fields, and sections

`update` is multi-mode (status, field, and/or section — not all require mutual exclusion, but each
mode needs its own required args).

**Lifecycle transition** (positional status):

```bash
spur feature update H2 active
```

Valid statuses: `backlog → active → verifying → blocked → done → cancelled`, plus the frozen
`deprecated`. The lifecycle engine enforces legal transitions; `verifying` is the gate where AC
traceability must hold (L4). **One active goal** at a time is enforced by `check` (a corpus invariant).

**`deprecated` — frozen, not terminal (ADR-136).** The state means *retained and frozen*: the record
stays readable and countable, but nothing may attach new work to it or advance it. It is entered from
`backlog`, `active`, `verifying`, `blocked` and `done`, and left only to `active` (un-deprecate,
mandatory History entry) or `cancelled` (removed) — every other edge out of `deprecated` is undeclared
and refused by the graph. The freeze, as shipped:

- **Task links are refused** — `task create`, `update --feature` and `batch-create` exit non-zero and
  write nothing (no sibling hint; `--no-reopen` is irrelevant for a frozen parent):

  ```
  parent-feature-status: feature <id> is deprecated (frozen); new tasks cannot link to it. Run removal work under its own feature, or un-deprecate: spur feature update <id> active
  ```

- **`L4.feature-deprecated`** — `task check` warns (does not error) for a *live* task under a
  deprecated feature; a terminal task is the correct end state and gets no finding; `--strict`
  elevates the warning as usual:

  ```
  Feature "<id>" is deprecated (frozen) — re-parent this live task (`spur task update <wbs> --feature <otherId>`) or cancel it.
  ```

- **`update --section` still lands** (exit `0`), appending a warning to `warnings[]`:

  ```
  Feature <id> is deprecated (frozen); change it only as part of removal
  ```

- **`sync` / `refresh` / `check --fix` never move it** — derivation is sticky and returns the no-op
  proposal `{ from: 'deprecated', to: 'deprecated', reason: 'Feature is deprecated (frozen)' }`.

- **`advance` refuses** with exit `1`, naming the un-deprecate command:

  ```
  <id> is deprecated; un-deprecate first: spur feature update <id> active
  ```

**Scalar field set:**

```bash
spur feature update H2 --field priority --value P1
```

`--field` requires `--value`. This sets a single frontmatter scalar (e.g. `priority`).

**Section replace** (file-wins, same contract as `spur task update --section`):

```bash
spur feature update H2 --section "Acceptance Criteria" --from-file /tmp/ac.md
```

`--section` **requires** `--from-file` (exit `2` otherwise). Replaces the whole named section body.
The `## Tasks` block is still rebuilt by `refresh` (files win for that region).

Valid section names without a failed write: `spur task sections <wbs> list` (the same pointer
`spur task update --help` carries).

**Advance** (multi-hop forward walk):

```bash
spur feature advance H2              # walk forward until done (default)
spur feature advance H2 --to verifying
```

Walks the legal forward path (`backlog → active → verifying → done`) hop-by-hop until `--to`
(default `done`). No-op when already at the target; a `deprecated` feature is refused up front (see
the freeze block above).

## Acceptance criteria conventions

AC is the contract `check` validates and decomposition maps tasks against. Author scenarios in the
feature's `## Acceptance Criteria` as Gherkin.

### R-numbering

Every scenario carries an `R1, R2, …` prefix in its title:

```gherkin
Scenario: R1 — User can create a task with required fields
Scenario: R2 — Task creation fails gracefully on missing title
```

- **Sequential within a feature** — start at R1 per feature.
- **Stable forever** — never renumber after tasks are created; a new scenario takes the next free
  number. (Tasks reference AC by *scenario title*, normalized — the R-prefix is stripped on match —
  so a renumber silently breaks coverage.)
- **One R-number = one scenario** — never split a requirement across scenarios under one R-number,
  never merge two requirements into one scenario.

### Two tiers (authoring convention)

Tag scenarios `@core` (must ship; maps to a task in decomposition) or `@edge` (advisory error/edge
paths; may be deferred). This is a **planning convention** (DD-06), not a `check` gating feature
today — the validator currently treats all scenarios uniformly — but tagging lets decomposition and
future tiered gating tell them apart. Full rationale: `sp:spur-dev`'s AC style guide.

See [features/acceptance-criteria.md](features/acceptance-criteria.md) for the Gherkin template
and the checklist-vs-Gherkin two-format note.

## Traceability habits

The L4 layer of `check` reads the **task → feature** edges (`feature-id` in task frontmatter) and
the AC coverage map. Habits that keep it green:

- **Create tasks with `--feature <id>`** so the incoming edge exists (`spur task create … --feature H2`).
- **Match a task to AC by scenario title**, not R-number — coverage is computed on normalized
  titles, so keep titles stable even as you renumber-around them.
- **Before `verifying`**, run `spur feature check <id> --json` and clear: orphan scenarios (AC with
  no task), coverage orphans (tasks claiming AC that doesn't exist), and broken edges.
- **Run `refresh` after hand-edits or task status changes** so the `## Tasks` block and tree reflect
  the files (files win). This is **not** `sync` — it does not change feature status.
- **Scope `refresh` to one feature** with `--feature <id>` when only one feature's task links changed
  (INDEX.md is still regenerated for the whole tree): `spur feature refresh --feature H2`.
- **The broad sweep is explicit** (task 0625 R5a): bare `spur feature refresh` refuses to sweep; pass
  `--all` to rewrite every feature's `## Tasks` region. A bare sweep silently touched unrelated
  features during the A3 run.

## Roadmap and priority habits

Use feature hierarchy for user-facing capabilities and roadmap themes; keep technical-module mapping
as prose or notes unless the product surface is developer infrastructure. Priority is a scalar field
(`spur feature update <id> --field priority --value P1`), while status is lifecycle state
(`backlog → active → verifying → blocked → done → cancelled`, plus the frozen `deprecated`). Do not
conflate the two.

**Structure first:** [features/hierarchy-mece.md](features/hierarchy-mece.md) (MECE roots, when to
extend vs create). **Then priority:** [features/roadmap-priority.md](features/roadmap-priority.md).

For roadmap adjustment, apply the RICE/MoSCoW and strategy guidance from `sp:spur-dev`'s product
planning reference, then apply accepted deterministic changes through `spur feature update`,
`spur feature move`, `spur feature refresh`, and `spur feature check`.

## The gate — `check --json`

```bash
spur feature check H2 --json                       # one feature
spur feature check --json                          # whole tree
spur feature check --strict --json                 # warnings → failures
spur feature check H2 --inventory <eval-report.md> # also cross-check AC ↔ requirement inventory
```

With `--inventory <report>`, the `inventory-coverage` finding (1004 R1, unsuppressible error layer)
fails the check when a `## Requirement inventory` item has no covering scenario (`# covers: I<n>`)
and is not `[deferred: ...]`; a missing/empty inventory section is itself an error.

The 4-layer validator (frontmatter, AC syntax, children-limit/structure, L4 traceability) emits its
verdict and findings as a JSON **array**, one entry per feature (`jq '.[0].pass'`, `.[0].findings[].code`),
like `spur task check --json`. Gherkin AC must keep its `Feature:` line (`L3.ac-bdd-error`) and
every `Scenario:` title is the identity key tasks reference verbatim. **Query this, don't re-derive it** — the rules live in the CLI, never
restated as prose here. This is what `sp:spur-dev`'s feature-check gate loop runs.

## Status sync - `sync`

`spur feature sync` keeps a feature's **lifecycle status** honest against the states of its linked
tasks — if all tasks are `done`, the feature should advance to `done`; if tasks reopen, the feature
reopens. It computes a proposal (`from → to` with a `reason`) and, unless `--dry-run`, applies it
via real lifecycle transitions (dogfood / one-active-goal / L4 gates may deny a hop).

**Not for roster tables.** A stale `## Tasks` line (e.g. task still listed `todo` after it is `done`)
is fixed with `spur feature refresh --feature <id>` (or explicit `--all`), not `sync`. Use `sync --dry-run` first when you only want to
see the proposed status hop.

```bash
spur feature sync H2 --json                    # one feature
spur feature sync H2 --dry-run --json          # propose only, no write
spur feature sync --all --json                 # every feature with linked tasks
spur feature sync H2 --force                   # re-derive live: bypass replay + apply a reopen without confirmation
spur feature sync H2 --folder docs/custom-tasks --json   # non-default tasks folder
```

- **`deprecated` is sticky:** derivation returns no proposal for it
  (`reason: 'Feature is deprecated (frozen)'`), so neither `sync` nor `check --fix` moves a frozen
  feature — see the freeze block in §Editing a feature.
- **`[id]`** syncs one feature; **`--all`** syncs every feature with linked tasks. One of the two is
  required - exit `2` if neither is given.
- **`--dry-run`** reports proposed transitions without applying. **`--force`** applies a *reopen*
  proposal (status moving backward) without interactive confirmation **and** bypasses blocked-sync
  replay (below).
- **Blocked-sync suppression (1004 R3):** a BLOCKED outcome is persisted at
  `.spur/run/feature-sync-blocked-<id>.json` with an input fingerprint (feature content, linked
  task statuses, verdict mtimes); an identical next call replays the prior result
  (`suppressed: true`) instead of re-deriving. A changed input, `--force`, or a non-blocked
  outcome re-derives/clears. Dry-run never reads or writes the state.
- **Single-call completion after the verifying entry (1247):** entering `verifying` runs the
  feature-verification pass (1246), but the hop list was derived before that pass recorded its
  receipt. Sync re-derives **once** after a `verifying` hop lands, so a PASS receipt applies
  `verifying → done` in the same call (`appliedHops: ['verifying','done']`). A FAIL or still-missing
  receipt leaves the feature in `verifying` and still exits `0`; `proposal.reason` then names the
  receipt finding and the rework edge (`spur feature update <id> active`). The re-derive
  never runs when the verifying hop was not applied (guard denied, goal conflict, `--dry-run`).
- **`--json`** single-feature emits `{ proposal, applied, appliedHops[], suppressed? }`; `--all` emits
  `{ totalFeatures, evaluated, updatedCount, results[] }` where each result is the single-feature
  shape. `proposal` is
  `{ featureId, from, to, reason, requiresConfirm?, gateBlocked?, gateFindings?, hops? }`.
- **Exit codes:** `0` success (including NOOP), `1` error, `2` invalid usage (no id and no `--all`).

## Lifecycle playbook

| Stage | How | Gate / evidence |
| --- | --- | --- |
| **Create** | `spur feature create <name> [--parent <id>]`; place it MECE in the tree ([features/hierarchy-mece.md](features/hierarchy-mece.md)) | `spur feature check <id> --json` exits 0 |
| **Evaluate** | AC quality ([features/acceptance-criteria.md](features/acceptance-criteria.md)), [traceability](#traceability-habits), roadmap fit ([features/roadmap-priority.md](features/roadmap-priority.md)) | `sp:spur-doctor` report cites `check` rows |
| **Triage** | Structural finding → `check --fix`; stale roster → `refresh`; status drift → `sync --dry-run` then `sync` | `check` clean; `sync --dry-run` empty |
| **Enhance** | `update --section` for AC/scope; `move --dry-run` before re-parenting a subtree | Every task still links to a live AC |

- A feature is a capability, not a work list; tasks own execution.
- Re-parent with `move`, never by renaming IDs by hand.

## What this skill is NOT

- **Not the planning loop.** Intake → create → AC generation → check-loop → decomposition →
  batch-create is `sp:spur-dev`'s planning half (R3).
- **Not validation logic.** This skill says *run `check`*; the layers it enforces are CLI code.
- **Not tasks.** Task verbs, the WBS lifecycle, and section editing live in **`spur task` (see [tasks.md](tasks.md))**.

## References

| Reference | Covers |
| --------- | ------ |
| [features/verbs.md](features/verbs.md) | Per-verb flag detail, JSON shapes, the 4 check layers |
| [features/acceptance-criteria.md](features/acceptance-criteria.md) | Gherkin template, R-numbering, `@core`/`@edge`, traceability mechanics |
| [features/hierarchy-mece.md](features/hierarchy-mece.md) | MECE roots, create/extend/reparent/merge rules, root gate, depth limits |
| [features/roadmap-priority.md](features/roadmap-priority.md) | Roadmap hierarchy, priority/status conventions, and feature-tree adjustment workflow |

## See also

- **`sp:spur-dev`** — orchestrates these verbs into the planning + execution loop. Use it to
  *drive* planning; use this skill to *look up a verb* or *author AC*.
- **`spur task` (see [tasks.md](tasks.md))** — the companion for `spur task` (WBS lifecycle, section editing, the
  readiness matrix).

> **Shared option declarations (0618):** options shared across command modules resolve from
> `apps/cli/src/commands/shared-options.ts` (`SHARED_OPTIONS`). Never re-declare a shared flag
> inline in a command module — see SKILL.md "Shared option registry" and
> `docs/04_DESIGN.md` §1.0.1.
