---
name: spur-doctor
description: "Evaluate spur artifacts and plan/design Markdown from read-only evidence, reflect over sp:history-anatomy findings, and return a proposal table. Diagnoses artifacts, not runtime environments (that is spur agent doctor). Triggers: check artifact health, propose evolution, review legacy documents."
requires: [cli:spur, local-fs]
license: Apache-2.0
version: 1.0.0
metadata:
  author: spur
  platforms: "claude-code,codex,openclaw,opencode,antigravity,pi"
  category: artifact-composition
  interactions:
    - reviewer
    - inversion
  operations:
    - evaluate
    - reflect
    - propose
  openclaw:
    emoji: "🔬"
see_also:
  - sp:spur-cli
  - sp:spur-composer
  - sp:history-anatomy
  - sp:super-planner
---

# sp:spur-doctor — evaluate spur artifacts and propose changes

One cross-noun method (ADR-114, [spur artifact evolution](../../../../docs/design/spur-artifact-evolution.md)
§2): gather **read-only evidence** about tasks, features, rules, workflows, agent specs, and
plan/design Markdown; **reflect** over `sp:history-anatomy` findings; and return a
**proposal table**. It diagnoses spur artifacts — definitions, rules, corpus records and documents —
not runtime environments: whether an agent
binary, host session or tool install is healthy is `spur agent doctor`'s job, not this skill's.

## Read-only invariant

The doctor **writes nothing and executes no mutating verb**. Proposal `apply` cells may name
the authorized writer and its CLI route; they do not execute it. It performs no task, feature, rule,
workflow or document write. The operator accepts rows; `sp:spur-composer`
([../spur-composer/SKILL.md](../spur-composer/SKILL.md)) applies corpus rows, while a document
author applies plan/design rows using the
[spur-dev authoring guide](../spur-dev/references/document-authoring.md). A caller that wants a
record saves the returned table under `docs/reports/`; the doctor creates no artifact store.

- **History enters only through `sp:history-anatomy` findings.** Raw history records stay out
  of scope and are never re-interpreted here; history-anatomy is the only history interpreter.
- **Recurring reflection loops and coordination go to `sp:super-planner`** or a workflow — one
  bounded evaluation pass per invocation.
- **Forbidden surface: `spur agent loop`** (supervisor-internal). Agent specs are read only through
  `spur agent list --specs --json`.

## Evidence per noun

| Noun | Evidence (read-only) |
| --- | --- |
| task | `spur task check <wbs> --json` |
| feature | `spur feature check <id> --json` |
| rule | `spur rule trace --json`, `spur rule validate` |
| workflow | `spur workflow validate --json` (findings by `level`), `spur workflow profile <workflow> --json` |
| agent spec | `spur agent list --specs --json` |
| decision | `spur decision status --json`, `spur decision status --reliability --json`, `spur decision show <id> --json` |
| history | A `sp:history-anatomy` report ([../history-anatomy/SKILL.md](../history-anatomy/SKILL.md)), never raw history records |
| plan/design Markdown | The file itself, the project constitution, the relevant spur-dev template, and inbound index/links; no new CLI needed |

Every row of a proposal cites the evidence it rests on. No anchor, no proposal.

## Legacy plan and design review

Enumerate `docs/plans/*.md` and `docs/design/*.md` with `rg --files` and sort the paths. Include
every Markdown path in the review; JSON and other files are outside this contract. For a large set,
freeze the list and split it into named path groups by record type (for example
`docs/plans/*-brainstorm.md`, other plans, designs), at most ~40 files each, and combine their
coverage lists. Read each file and the project constitution before judging it. Report scanned paths
and counts of proposals and no-ops, so an omitted file is visible.

Compare each plan with the [plan template](../spur-dev/templates/plan.md) and each design with the
[design template](../spur-dev/templates/design.md), using the
[authoring guide](../spur-dev/references/document-authoring.md) for meaning. Look for missing or
unsupported `kind`, title, status, dates, material related links or useful tags; unclear objective,
premises, execution sequence or follow-up in a plan; unclear issue, context, solution, contract or
compatibility in a design; and a missing `04_DESIGN.md` pointer for a design satellite.
These are **review prompts**, not format errors. Keep specialized sections required by a producing workflow.

Judge metadata against the authoring guide's **frontmatter vocabulary** and **legacy metadata
upgrade** rules, so every row in a batch makes the same choice: the same key mapping, `title` from
the H1, `related` from owner keys or linking feature/task records, `created_at` source order
(legacy `date`, filename prefix, first commit, else flag), status mapping only when unambiguous,
and tags in record-type → feature → area order from the shared list. A row whose status or tag needs
judgment says so in `change` instead of picking a value. Never propose renumbering or renaming a
legacy heading.

Propose only evidence-backed, useful edits. A proposal names the exact file and heading or
frontmatter field, cites a line and the governing rule, and says what can be inferred and what
needs an operator answer. Preserve filenames, anchors, original dates, decisions and historical
status. Do not silently promote a proposal to current behavior, invent metadata, or rewrite a
whole file to fit a template. A conforming or intentionally specialized file is a no-op.

The `apply` cell for a document row points to the spur-dev authoring guide; the author edits an
accepted row in place, then runs `sp:doc-evolve` sync-check for affected key documents and verifies
links, headings, frontmatter and the `04` index when applicable. No bulk conversion or strict
validator is required for old files.

For a batch, the caller saves each group's table as
`docs/reports/YYYY-MM-DD-<group>-doc-upgrade-review.md`. After the operator accepts rows, the author
applies one group's metadata-only rows together and commits them as one change; body restructuring
rows stay per file. Flagged rows wait for the operator's answer.

## Workflow step profile and cache-window flags

The step profile (`spur workflow profile`, aggregation core in `packages/app/src/workflow/step-profile.ts`) reads
`spur workflow trace` for a workflow's last N completed, non-dry runs. Per node and action kind it
reports run count, executions, p50 and max `durationMs`, p50 idle gap before the step, session mode
(`fresh`, `resumed` or `mixed`) and `cacheHit` p50 with its coverage — satellite §10 step evidence.

```bash
spur workflow profile <workflow> --json
```

`W` is the cache window, **300** seconds by default (satellite §10). The script computes every flag
arithmetically; doctor maps the flag ids to proposals and never re-derives numbers from prose. Each
flag and each composition finding becomes one proposal row with action class **workflow
optimization**, and the change comes from the §10 table:

| Evidence | Flag | Proposed change |
| --- | --- | --- |
| Validate finding, `level: error` | always | Extract to an owner from the closed fix vocabulary |
| Validate finding, `level: warn` | always | Extract, or record a stays-shell reason inside the warn band |
| Deterministic step | `step-over-window` — p50 > W | Split it, or move the slow work out of the step |
| Resumed `agent.run` | `resume-after-idle` — p50 idle gap before it > W | `freshSession: true` with the prior artifact as handoff |
| Resumed `agent.run` | `resume-cold-cache` — `cacheHit` p50 < 0.5, with evidence | The same, or move a long in-step tool call to a deterministic step |
| `agent.run` | `agent-run-over-2w` — p50 > 2W | Split at an artifact seam, or no-op when none exists |

- The two validate finding rows classify by `level` alone and carry no flag id.
- A row with `cacheHit.known: 0` raises no cache flag. Its cache evidence is **unknown, never a zero
  hit rate**, and doctor reports it as unknown rather than as a 0% hit.
- A proposal that changes a shared workflow goes through §7 of the composition ladder
  ([spur-composer](../spur-composer/SKILL.md)), including its recorded operator consent.

## Decision flags

Decision evidence is `spur decision status --json` (catalog and per-maker readiness) and
`spur decision status --reliability [--since <iso>] --json` (per decision × maker). Each flag is a
predicate over those fields, so compute it with `jq` and never estimate from prose. Each flag becomes
one row with action class **workflow optimization**. A catalog or config change routes through
`sp:spur-composer` and the decision lifecycle
([decision/lifecycle.md](../spur-cli/references/decision/lifecycle.md)).

| Evidence | Flag | Proposed change |
| --- | --- | --- |
| `status`: `loadErrors[]` or `duplicateIds[]` non-empty | `catalog-error` | Fix the named catalog file; a layer collision is renamed, not suppressed |
| `status` `makers[]`: `evidence.recorded > 0` and `evidence.accepted == 0` | `maker-never-accepted` | Re-point `decisions.makers.<id>` for the decisions in `serves`, after `--probe` confirms the maker answers |
| `status` `makers[]`: `configuredBy` non-empty and `evidence.recorded == 0` | `maker-unrecorded` | Run `spur decision status --probe`; propose only when the probe fails |
| `--reliability` `groups[]`: `samples >= 10` and `acceptedRate < 0.5` | `low-accept-rate` | Read the dominant `fallbacks` reason: `low-confidence` → tune criteria or `minConfidence`, or change the maker; `no-backend` / errors → maker config; invalid answers → the criteria vocabulary |
| A workflow step's shell command (not a YAML comment) runs `spur decision run` — read it from `spur workflow show <workflow> --json` | `shell-decision-run` | Convert to a typed `decide` step plus a projection. The shell call ignores both workflow switches |

- `samples < 10` is not evidence: the row says so instead of raising `low-accept-rate`.
- A run's rows under `.spur/run/*.decision` explain one route; the reliability report is the only
  rate evidence. Never compute a rate from row files.
- A decision whose `source: default` rows are expected (switch off, `reason: disabled`) is a no-op.

## Reflection map over history findings

For each history-anatomy finding (`key`, `category`, `trend`, `ownerSurface`), assign **exactly
one** action class. The first matching row wins:

| # | Finding | Action class |
| --- | --- | --- |
| 1 | `trend` is `resolved` or `improved` | no-op |
| 2 | `category` is `positive` | doc or learning |
| 3 | Automatable, per step 1 of the [placement rule](../../references/environment-lens.md#placement-rule) | rule candidate |
| 4 | `ownerSurface` is a workflow definition | workflow optimization |
| 5 | `ownerSurface` is a doc, skill, reference or steering file | doc or learning |
| 6 | Anything else | task |

The five action classes are closed: **task**, **rule candidate**, **workflow optimization**,
**doc or learning**, **no-op**. The doctor classifies the report's findings and never derives new
ones from raw records — that would make it a second history interpreter.

Feature H85 rides this map unchanged: `reliability:mcp-tool:<tool>:failure-rate` and
`coverage:<kind>:<name>:zero-use` findings are ordinary `reliability` / `coverage` rows, so a failing
protocol surface becomes a task and an unused authored surface becomes a deletion candidate for H85
(the doctor proposes nothing beyond the finding; H85 owns the cut).

## Proposal table

Return one row per actionable finding, with exactly these columns:

| Column | Content |
| --- | --- |
| `key` | The finding key, or `<noun>:<id>:<check>` for an artifact finding |
| `evidence` | CLI output, report section, or document path and line the row rests on |
| `action` | One action class from the reflection map (or the per-noun evaluation) |
| `change` | The proposed change, in one line |
| `apply` | The `spur`/composer route for corpus rows or the spur-dev authoring guide for document rows |
| `verify` | The evidence to re-run after applying |

Rules:

- Corpus `apply` routes use a `spur` verb or gated composer step; document rows use the spur-dev
  authoring guide. The doctor itself never edits either surface. Shared-workflow rows route
  through the composition ladder's shared step.
- A `task` row carries the finding `key` in the task body (the history-anatomy handoff route).
- Rows are proposals only. No applied change, diff, or command output claimed as run.

### Typed proposal payload and Self-Improvement Memory (I622)

Read the ledger before reflecting, so the pass does not re-propose a dead end:

```bash
spur workflow memory --json
```

`negativeTrials[]` carries the hypotheses and root causes already rejected, reverted or errored;
`positiveTrials[]` the promoted / PR-opened ones with their measured deltas — prior successes to
resemble, not dead ends to avoid; `cooldowns[]` the targets inside an active cooldown window. Drop a
candidate row whose `(findingKey, targetPath)` is cooling down or whose hypothesis already failed
there, unless the row states a distinctly new hypothesis worth an `overrideHypothesis`. Treat a
`positiveTrials[]` row as evidence that direction already paid off: propose the next step from it
rather than re-deriving the same improvement.

Alongside the six-column table, return a JSON array of proposals matching
`evolutionProposalInputSchema` — `source: "spur-doctor"`, `findingKey` (the row `key`),
`targetSurface`, `targetPath`, `autonomyTier` `0..3`, `hypothesis`, `expectedDelta` object, and
`evidenceRef`. The payload and the table carry the same rows: one item per proposed change with a
stable finding key, and no item for a no-op row. A caller saves the array and ingests it:

```bash
spur workflow proposal-ingest --file <payload.json> --json
```

That command is the row's `apply` route for queue rows; the operator, or `sp:spur-composer`, runs it.
**The doctor still executes nothing** — no ingest, no ledger row, no file write. A suppressed item
comes back as `reason: sim-cooldown` or `sim-repeat-negative`, which is the ledger agreeing with the
skip. When `spur workflow memory` is unavailable, emit the table and payload as text and say the SIM
read was skipped — Markdown-only degradation, never a failure.

## What this skill is not

- **Not the applier.** `sp:spur-composer` applies accepted corpus rows and document authors apply
  accepted document rows; this skill performs no write.
- **Not a runtime doctor.** Environment, binary and session readiness belong to
  `spur agent doctor`; this skill diagnoses artifacts from read-only evidence.
- **Not a history interpreter.** Findings come from `sp:history-anatomy` reports, never from raw
  history records.
- **Not a loop.** Recurring evolution passes belong to `sp:super-planner` or a workflow.
