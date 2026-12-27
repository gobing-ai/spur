---
name: spur-composer
description: "Select, compose and tune spur artifacts — tasks, features, rules, workflows, decisions, agent specs and project Board modules. Owns workflow catalog selection, the ephemeral→project→shared ladder, ADR-115 budgets, trace-driven rule tuning and applying accepted sp:spur-doctor proposals. Triggers: compose a workflow, tune a rule, add a Board module."
requires: [cli:spur, local-fs]
license: Apache-2.0
version: 1.0.0
metadata:
  author: spur
  platforms: "claude-code,codex,openclaw,opencode,antigravity"
  category: artifact-composition
  interactions:
    - inversion
    - companion
  operations:
    - select
    - compose
    - tune
    - apply
  openclaw:
    emoji: "🎼"
see_also:
  - sp:spur-cli
  - sp:spur-doctor
  - sp:super-planner
---

# sp:spur-composer — compose, select and tune spur artifacts

One cross-noun method (ADR-114, spur artifact evolution (Spur source: docs/design/spur-artifact-evolution.md)
§2): **select** an existing artifact, **compose** a new one up the ladder, **tune** it against
evidence, and **apply** the proposals the operator accepts from `sp:spur-doctor`. It never judges
its own output and never runs a recurring loop — evaluation is the doctor's job.

## Boundary — read before composing

- **Verbs and flags live in `sp:spur-cli`.** This skill links references; it never restates a verb
  or flag catalog: [../spur-cli/SKILL.md](../spur-cli/SKILL.md).
- **Recurring loops and coordination go to `sp:super-planner`** or a workflow — not here. This skill
  runs one bounded composition or tuning pass per invocation.
- **Forbidden surface: `spur agent loop`** (supervisor-internal). Agent specs are read through
  `spur agent status`; they are declared in the fleet config, not authored by a CLI verb.
- **Writes land only through `spur` verbs** and the ladder's gated file steps (§ below). The shared
  step additionally needs recorded operator consent plus `build:bundle` parity.

## Covered nouns

| Noun | Composition / tuning method | Verb reference |
| --- | --- | --- |
| task | Apply accepted doctor rows via the CLI-gated corpus surface; author variants through the task reference's conventions | [../spur-cli/references/tasks.md](../spur-cli/references/tasks.md) |
| feature | Apply accepted rows through `spur feature update --section --from-file`; keep acceptance criteria in Gherkin | [../spur-cli/references/features.md](../spur-cli/references/features.md) |
| rule | The trace-driven tuning loop (§ Rule tuning loop) | [../spur-cli/references/rules.md](../spur-cli/references/rules.md) · [fine-tuning](../spur-cli/references/rules/fine-tuning.md) |
| workflow | Catalog selection, the composition ladder, and the ADR-115 budgets (§ below) | [../spur-cli/references/workflows.md](../spur-cli/references/workflows.md) · [operations](../spur-cli/references/workflows/operations.md) |
| decision | Select an existing id, place new entries up the layer ladder, tune maker/criteria from reliability evidence, adopt in workflows by class (§ Decision composition) | [../spur-cli/references/decision.md](../spur-cli/references/decision.md) · [lifecycle](../spur-cli/references/decision/lifecycle.md) |
| agent spec | Read through `spur agent status`; fleet member specs are derived in memory from `agent.fleet` (never written to `.spur/agents/`) | [../spur-cli/references/agent.md](../spur-cli/references/agent.md) |
| board module | Declare under `bootstrap.modules`, gated by the serve preflight (§ Board module composition) | [../spur-cli/references/serve.md](../spur-cli/references/serve.md) |

Do not drive the planning→execution lifecycle from here — that is `sp:spur-dev`.

## Project context

Confirm the target project root and requested outcome (recommend, draft, apply or run).
For recommendations, report the match and evidence, then stop before writes or execution.
Check the installed leaf command’s `--help` before use. If catalog discovery fails, report
the blocker and keep any draft in the response. Only a successful lookup can establish no match.
Paths labeled “Spur source” refer to the matching upstream release. In downstream projects
use bundled references and installed schemas. Flag any missing contract before applying changes.

## Workflow catalog selection

Run this **before composing anything new**, exactly as the
[find-existing-workflow](../spur-cli/references/workflows/operations.md#sub-procedure-find-existing-workflow)
procedure: the catalog is `spur workflow list --json` across all layers, and each entry's
`description` is its intent.

| Catalog match | Action |
| --- | --- |
| Matches the intent | **Reuse it as is.** Execute only when requested. No new artifact. |
| Near match | Preview the difference from the resolved workflow in scratch first. For a project-wide change use a **same-name override in the project layer** (`.spur/workflows/<name>.yaml`) — the project layer wins name resolution — and tune from there. |
| No match | **Compose** up the ladder (§ Composition ladder). |

Never glob a folder to enumerate candidates: layers you skip that way are layers a bare name
cannot resolve from.

## Composition ladder

| Step | Location | Gate before use |
| --- | --- | --- |
| ephemeral | A scratch file outside every layer (for example under `.spur/run/`), run by explicit path | `spur workflow validate`, `spur workflow run --dry-run`, a `spur workflow show` preview |
| project | `.spur/workflows/<name>.yaml` | The same gates |
| shared | the spur repository's shipped shared workflow layer (layer id `shared` in `spur workflow list --json`) as `<name>.yaml` | The same gates, **plus recorded operator consent and `build:bundle` parity** |

- `spur workflow validate --json` exits 1 on an error-level composition finding, so a definition
  over a cap cannot climb. Warn-level findings do not block a step.
- Verify each step through the shared
  [validate-and-dry-run](../spur-cli/references/workflows/operations.md#sub-procedure-validate-and-dry-run)
  core. The shared step is a promotion, not a copy: record the operator consent that authorizes it,
  then rebuild the bundle (`bun run --filter @gobing-ai/spur build:bundle`) so the shipped config
  matches.
- In an adopting project the shared layer is the installed package and is read-only — the project
  step is the tuning path there.

## Composition budgets (ADR-115)

The consolidation and cache-window rules are taught once in
[workflow-fit-and-tuning.md](../spur-cli/references/workflows/workflow-fit-and-tuning.md#consolidation-and-cache-windows-adr-115)
and owned by the
workflow composition contract (Spur source: docs/design/workflow-composition-contract.md#composition-budgets-adr-115);
link them, never restate them. While composing or tuning a workflow, apply them with the ADR-115
budgets:

- **Merge adjacent model steps** only when they share a role and an executor **and** no gate, HITL
  state or independence boundary sits between them.
- **Never merge an author step with the review or verify step that certifies it** — those keep
  `freshSession: true`.
- **Run long deterministic work outside `agent.run`** — an in-step tool call that outlasts the
  cache window idles the model and cold-rewrites the prefix.

A new model step in a shared workflow raises its `pipeline-budgets` `modelQueries`; that needs a
recorded decision before the shared step.

## Board module composition

A project adds its own Spur Board modules (ADR-128) by declaration, never by editing the installed
package. The contract — the `react`/`iframe` union, the `@gobing-ai/spur/board` type, the Vite
externals and the frame/trust limits — is owned by
downstream Board modules §6 (Spur source: docs/design/downstream-board-modules.md#6-authoring-guide);
the user walkthrough is
the customization guide (Spur source: docs/help/how_to_customize_project_modules.md).
Whatever the shell must look like — anatomy, tabs, density, states, tokens — is owned by
root `DESIGN.md` § Product UI — Module Shell (Spur source: DESIGN.md#product-ui--module-shell-built-in-and-downstream-modules).
Link them, never restate them; [references/board-module-ui.md](references/board-module-ui.md) is
the one routing index for the `compose` and `build` rows below.

| Step | Action |
| --- | --- |
| select | A built-in module or an existing declaration already covers the need → no new module. An app that already runs and permits framing → `type: iframe`. Otherwise → `type: react`. |
| compose | Add one declaration to the project `.spur/config.yaml` `bootstrap.modules` list. Stage it with `enabled: false` first: it is fully validated (id shape, duplicates, host/retired collisions) but loads no assets. The shell contract and the starter template are routed by [references/board-module-ui.md](references/board-module-ui.md). |
| build | `react` only: start from the starter template ([references/board-module-ui.md](references/board-module-ui.md) → `templates/board-module/`) and build its ESM entry plus CSS into the declared `directory`, externalizing exactly the `imports` keys of the installed `web/board-runtime.json`. Building the module is the project's code work, not composer's. |
| gate | Restart `spur self serve`; the preflight fails startup on any declaration, asset or runtime-version error. Confirm the module in `GET /api/board/modules` and open `/board/modules/<id>`. `spur self serve --json` is a dry port probe and does **not** run this preflight. |
| enable | Flip to `enabled: true`, restart and reload. There is no hot reload. |

- The module is project-owned: it never climbs a shared layer, and it needs no `build:bundle`.
- Declare only trusted code — importing a `react` entry evaluates it. Spur never starts or proxies an
  `iframe` app, and a frame the child refuses stays blank by design.
- Changing a built-in module is internal Board work in the spur repository
  (Spur source: docs/help/how_to_add_a_new_ui_module.md),
  not a downstream declaration.

## Rule tuning loop

Start from trace evidence, never from a guess:

1. `spur rule trace <runId> --json` — read the per-rule `evaluations` findings and severities.
2. Classify each hit: true positive, false positive, or noise.
3. Tune with the [fine-tuning levers](../spur-cli/references/rules/fine-tuning.md) — severity,
   glob scoping, exemptions, preset composition.
4. `spur rule validate` on the tuned rule files.
5. `spur rule run` on the affected inputs (constitution T11 — affected inputs, not a corpus sweep).
6. Trace again and compare. A tuning with no trace pair behind it is a preference.

## Decision composition

Same select → compose → tune shape, applied to the decision catalog
([lifecycle](../spur-cli/references/decision/lifecycle.md)):

1. **Classify first.** keep-deterministic, rescue-only, adopt or keep-human (lifecycle §1). Only
   adopt and rescue-only become a catalog entry.
2. **Select.** `spur decision list --json`; reuse an id whose criteria fit.
3. **Compose up the ladder.** `.spur/decisions/<file>.yaml` (project) → `config/decisions/` (shared,
   recorded operator consent + `build:bundle`). A project file shadows the shipped file of the same
   basename whole.
4. **Tune from evidence.** Labelled `spur decision run --maker <name>` fixtures, then
   `spur decision status --reliability --json`; one lever per pass (lifecycle §6). The maker
   override goes in operator config, never the shipped catalog.
5. **Adopt in a workflow.** One catalog-reference `decide` step per change, validated with
   `spur workflow validate` and `spur workflow run --dry-run`; the fallback must stay safe with
   `workflows.decideDecisionMaker` off.

## Applying doctor proposals

`sp:spur-doctor` ([../spur-doctor/SKILL.md](../spur-doctor/SKILL.md)) returns a proposal table;
the operator accepts rows; **this skill applies them**:

1. For each accepted row, check its target and evidence against current project state. Skip satisfied rows and stop on stale or conflicting inputs.
   For a current row, run its `apply` route — always the `spur` verb or ladder step named in
   the row. Composer never invents a write route.
2. Re-run that row's `verify` evidence and confirm it clears. If verification fails after a write,
   report “changed, unverified” with the affected path or id and failed check. Inspect current
   state before retrying to avoid duplicate writes.
3. A `task` row carries the history-anatomy finding `key` in the task body — the existing handoff
   route. Keep it.
4. A row that changes a shared workflow goes through the ladder's shared step and its recorded
   consent.

A caller that wants a record saves the accepted table under `docs/reports/`; this skill creates no
artifact store.

## What this skill is not

- **Not the judge.** `sp:spur-doctor` evaluates artifacts and proposes; code review is
  `sp:super-reviewer`.
- **Not a loop.** Recurring evolution loops and multi-agent coordination belong to
  `sp:super-planner` or a workflow definition.
- **Not a catalog.** Verb, flag, output and exit semantics live in the `sp:spur-cli` references
  linked above.
