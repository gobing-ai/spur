---
kind: design
title: "Spur artifact composition and evolution (feature I21)"
created_at: 2026-09-11
updated_at: 2026-12-07
related: [I21, "0819", "0820", "0827", "0955", "1079"]
tags: [system, I21, plugin, workflow]
---

# Spur artifact composition and evolution (feature I21)

**Area:** workflow layers for `spur workflow list` and name resolution; the `sp:spur-composer` and
`sp:spur-doctor` skills; the `sp:expert-spur` boundary.
**Decisions:** ADR-113 (workflow layers), ADR-114 (spur-* skill family), ADR-115 (composition
budgets, §10). Surface shapes stay with
their owners: [CLI contracts](cli-contracts.md) (`workflow list` and `show`) and
[configuration contracts](configuration-contracts.md) (`workflows.paths`, runtime resolution).

## 1. Workflow layers (ADR-113)

| Order | Layer id | Folder | Listed when |
| --- | --- | --- | --- |
| 1 | `project` | `<cwd>/.spur/workflows` | Always, even when the folder is missing or empty |
| 2 | `registered` | Each `workflows.paths` entry as an absolute path, in config order (global config, then project config) | It is not the project or shared folder and is not already listed |
| 3 | `shared` | The installed package's `config/workflows` (`bundledConfigRoot()/workflows`) | The package tree resolves; not in the compiled-binary case |

- One application function returns this ordered list. `WorkflowService.list` scans it, and bare-name
  resolution probes it in the same order, so `list` shows exactly the folders a name can resolve
  from. A listed name is resolved across those layers before shared filename aliases; `show`
  uses the same resolver, including registered-only names. Explicit file paths still resolve
  first and keep the `project` label.
- Dedupe compares normalized absolute paths, after `bundled:` expansion and without a trailing
  slash. The legacy entries `.spur/workflows/`, `bundled:workflows` and an absolute package path
  collapse into the project or shared layer, so existing configs keep working.
- A layer id names the tier and `path` names the folder, so several layers may carry the id
  `registered`. An entry's `source` is the id of the layer the file came from.
- The seeded `~/.config/spur/workflows` copy is not a layer unless it is registered. The `global`
  mirror that `list` used to scan (`~/.config/spur/<path>`) is removed.
- Persisted `definitionSource.layer` takes `project`, `registered` or `shared`. Readers map the
  legacy value `bundled` to `shared`, so an inline run started before the rename still resumes.
- Rule layers keep their own vocabulary, including `bundled`. Rules are per-project samples and are
  out of scope.

## 2. Roles (ADR-114)

| Surface | Owns | Never |
| --- | --- | --- |
| `sp:spur-cli` | Verb, flag, output and exit semantics per noun, plus the per-noun procedures (ADR-054) | Cross-noun method |
| `sp:spur-dev` | The planning → execution lifecycle | Composition or evaluation method |
| `sp:spur-composer` | Select, compose, tune and promote artifacts; apply accepted proposals | Judge its own output; run recurring loops |
| `sp:spur-doctor` | Evaluate corpus artifacts and plan/design Markdown from read-only evidence; reflect over history findings; propose changes | Any corpus or document write |
| `sp:expert-spur` | One bounded corpus campaign per dispatch, over the three skills above | Lifecycle, batches, recurring loops, coordination dispatch, `spur agent loop` |
| `sp:super-planner` | Batches, recurring evolution loops, multi-agent coordination | Corpus method |

Composer and doctor link the `sp:spur-cli` references for verbs and existing per-noun procedures;
they never restate a verb or flag catalog. They cover tasks, features, rules, workflows and agent
specs; doctor also reads history findings and plan/design Markdown.

## 3. Doctor evidence per noun

| Noun | Evidence (read-only) |
| --- | --- |
| task | `spur task check <wbs> --json` |
| feature | `spur feature check <id> --json` |
| rule | `spur rule trace --json`, `spur rule validate` |
| workflow | `spur workflow list --json`, `spur workflow validate --json`, `spur workflow trace --json`, the step profile (§10) |
| agent spec | `spur agent list --specs --json` (§9) |
| decision | `spur decision status --json`, `spur decision status --reliability --json`, `spur decision show <id> --json` |
| history | A `sp:history-anatomy` report, never raw history records |
| plan/design Markdown | File content, constitution, spur-dev template, and inbound index/links |

## 4. Reflection map

Doctor reads each history-anatomy finding (`key`, `category`, `trend`, `ownerSurface`) and assigns
exactly one action class. The first matching row wins.

| # | Finding | Action class |
| --- | --- | --- |
| 1 | `trend` is `resolved` or `improved` | no-op |
| 2 | `category` is `positive` | doc or learning |
| 3 | Automatable, per step 1 of the [placement rule](../../plugins/sp/references/environment-lens.md#placement-rule) | rule candidate |
| 4 | `ownerSurface` is a workflow definition | workflow optimization |
| 5 | `ownerSurface` is a doc, skill, reference or steering file | doc or learning |
| 6 | Anything else | task |

History-anatomy stays the only history interpreter. Doctor classifies its findings and never
derives new ones from raw records.

## 5. Proposal and apply

Doctor returns a proposal table and writes nothing:

The doctor also reviews existing `docs/plans/*.md` and `docs/design/*.md` against the lightweight
`sp:spur-dev` templates. It reports complete path coverage, cites file lines and constitution
rules, and proposes only history-preserving edits. A document author applies accepted rows in
place using the spur-dev authoring guide; `sp:doc-evolve` checks affected key-document sync.
Legacy Markdown remains readable without bulk migration or a strict format gate.

| Column | Content |
| --- | --- |
| `key` | The finding key, or `<noun>:<id>:<check>` for an artifact finding |
| `evidence` | The CLI output, report section, or document line the row rests on |
| `action` | One action class from §4 |
| `change` | The proposed change, in one line |
| `apply` | Corpus verb/procedure or the spur-dev authoring guide for document rows |
| `verify` | The evidence to re-run afterwards |

The operator accepts rows. Composer applies accepted corpus rows through their `apply` routes;
document authors apply accepted document rows, then re-run their `verify` evidence. A task row
carries the finding `key` in its body, as the history-anatomy handoff route requires. There is no
new artifact store: a caller that wants a record saves the table under `docs/reports/`.

### 5.1 Typed proposal queue and Self-Improvement Memory (feature I622)

The table's machine-readable half is a typed ledger, not an artifact store (ADR-011 keeps
persistence in `packages/domain`, ADR-130 keeps the surface under existing nouns):

| Piece | Owner | Contract |
| --- | --- | --- |
| `evolution_proposals` / `evolution_trials` tables | `packages/domain` (migration `0059_spur_cli_evolution_ledger`) | typed queue + trial ledger in `.spur/spur.db`; one *active* proposal per `(finding_key, target_path)` is a DB invariant |
| `EvolutionService` | `packages/app` | validate-all-then-write ingestion, SIM suppression, memory lookup, atomic trial record |
| `spur workflow proposals` · `proposal-ingest` · `memory` · `trial-record` | `apps/cli` | inspection, ingestion, memory read and trial recording — all `--json` / `--json-envelope` |

Both producers emit a sidecar beside their Markdown: `history-anatomy` writes
`.spur/run/<runId>-anatomy-proposals.json` and its publish stage ingests it, `sp:spur-doctor` returns
an equivalent payload with its table and names `spur workflow proposal-ingest --file <path> --json`
in its `apply` column. **The doctor's read-only boundary is unchanged:** it never runs the ingest,
never writes a ledger row, and degrades to Markdown-only when the verbs are unavailable. Ingestion is
the caller's (or composer's) action.

Self-Improvement Memory is why the loop does not oscillate: before proposing, a producer reads
`spur workflow memory --json` — prior `rejected` / `reverted` / `error` trials with their hypotheses
and root causes, the `promoted` / `pr-opened` trials whose measured deltas show what already worked,
plus active `cooldownUntil` windows — and skips a repeat (`sim-repeat-negative`) or a cooling-down
target (`sim-cooldown`) unless it states a distinctly new hypothesis with `overrideHypothesis`.
Only the negative trials and cooldowns suppress; a promoted hypothesis never blocks a follow-up.
The ledger is what makes "we already tried that" a recorded fact instead of model memory. Contract:
[RSI proposal queue and SIM](rsi-proposal-queue-and-sim.md) §2.2.

## 6. Workflow catalog and selection

- The catalog is `spur workflow list --json` across all layers. Each entry carries the definition's
  top-level `description` as its intent, or `null` when there is none.
- Selection: run a catalog match as is. Tune a near match with a same-name override in the project
  layer, which wins by §1. Take a request with no match up the ladder in §7.
- Parity: a test fails when a `config/workflows/*.yaml` definition has no non-empty `description`.
- The `sp:spur-cli` find-existing-workflow procedure reads `spur workflow list --json` instead of
  globbing `.spur/workflows`.

## 7. Composition ladder

| Step | Location | Gate before use |
| --- | --- | --- |
| ephemeral | A scratch file outside every layer (for example under `.spur/run/`), run by explicit path | `spur workflow validate`, `spur workflow run --dry-run`, a `spur workflow show` preview |
| project | `.spur/workflows/<name>.yaml` | The same gates |
| shared | `config/workflows/<name>.yaml` in the spur repository | The same gates, plus recorded operator consent and `build:bundle` parity |

`spur workflow validate` exits 1 on an error-level composition finding (§10), so a definition over a
composition cap cannot climb the ladder. Warn-level findings do not block a step.

In an adopting project the shared layer is the installed package and is read-only, so the project
step is the tuning path. Pipeline promotion inside the spur repository also keeps the stricter
gates of the [workflow composition contract](workflow-composition-contract.md#exit-and-promotion-gates).

## 8. Rule tuning loop

`spur rule trace --json` → classify each hit as a true positive, false positive or noise → tune with
the [fine-tuning levers](../../plugins/sp/skills/spur-cli/references/rules/fine-tuning.md) →
`spur rule validate` → `spur rule run` on the affected inputs → trace again. Tuning starts from
trace evidence, never from a guess.

## 9. Agent specs and team retirement

Agent specs stay in scope. They are the occupant identity of the
inter-agent control plane (`OccupantRef.specId`, [inter-agent control plane](inter-agent-control-plane.md)
§2), addressed by `spur agent run --spec` and observed through A2A task outcomes, so they outlive the
`team` noun (removed at the G64 cutover, 2026-09-14). A spec is either hand-authored under
`.spur/agents/<id>.yaml` or derived in memory from the `agent.fleet` declaration (G72, task 1079):
fleet specs are never written to disk, the declaration wins an id clash, and a stale
`fleet:generated` file is ignored. Composer and doctor read them only through
`spur agent list --specs`, whose rows carry `source: file|fleet`.

## 10. Composition budgets and step evidence (ADR-115)

Composer composes to the budgets and doctor judges by them. The numbers and posture live in
[surface governance](harness-surface-governance.md) §1, the rules in the
[workflow composition contract](workflow-composition-contract.md#composition-budgets-adr-115).
Plugin readers learn both from the `sp:spur-cli` reference
`references/workflows/workflow-fit-and-tuning.md`.

**Doctor's workflow evidence.**

- `spur workflow validate --json`: composition findings by `level`.
- The step profile: `spur workflow profile` (formerly the plugin script
  `workflow-step-profile`, absorbed by script-absorption PR-6) reads `spur workflow trace --json` for a workflow's last N completed runs and
  returns, per node and action kind: run count, p50 and max `durationMs`, p50 idle gap before the
  step, session mode (`fresh` or `resumed`) and `cacheHit` p50 with its coverage. Only executors
  that report token usage yield cache evidence; a missing value is unknown, never zero.

**Flags and proposals.** Each flag becomes a §5 proposal row with action class *workflow
optimization* (§4 row 4). W is the cache window, 300 s by default.

| Evidence | Flag | Proposed change |
| --- | --- | --- |
| Validate finding, `level: error` | always | Extract to an owner from the closed fix vocabulary |
| Validate finding, `level: warn` | always | Extract, or record a stays-shell reason inside the warn band |
| Deterministic step | `step-over-window` — p50 > W | Split it, or move the slow work out of the step |
| Resumed `agent.run` | `resume-after-idle` — p50 idle gap before it > W | `freshSession: true` with the prior artifact as handoff |
| Resumed `agent.run` | `resume-cold-cache` — `cacheHit` p50 < 0.5, with evidence | The same, or move a long in-step tool call to a deterministic step |
| `agent.run` | `agent-run-over-2w` — p50 > 2W | Split at an artifact seam, or no-op when none exists |

A proposal that changes a shared workflow goes through the §7 shared step and its recorded consent.
