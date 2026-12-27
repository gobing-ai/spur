---
description: Lens-routed refactoring with a preservation contract — taste lenses classify findings against the shared schema; cutting/breaking changes pause for operator approval
requires: [cli:spur, local-fs]
role: reviewer
argument-hint: "[<description>] [--scope <path>] [--focus <api|architect|tests|ui|auto>] [--fix <none|blockers-first|all>] [--check <cmd>] [--agent <inline|auto|name>] [--auto]"
allowed-tools: ["Bash", "Read", "Edit", "Skill"]
---

# Dev Refactor

Wraps the **sp:code-refactoring** skill.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `[<description>]` | Free-text steering for the lenses (e.g. "pagination consistency"). | — |
| `--scope` `<path>` | Path bound; no edit may land outside it. | working tree |
| `--focus` `<api\|architect\|tests\|ui\|auto>` | Lens set; comma list allowed (`api,tests`). | auto |
| `--fix` `<none\|blockers-first\|all>` | Apply policy; `blockers-first` = P1/P2. | none |
| `--check` `<cmd>` | Trusted verification command for the baseline and per-finding checks. | configured project gate (wrapper passes its bound literal; unbound stops `trusted-check-missing`) |
| `--agent` `<inline\|auto\|name>` | Who runs the model-bearing analysis. | inline |
| `--auto` | Skip objective gates only; cutting/breaking taste gates still pause. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-refactor [<description>] [--scope <path>] [--focus <api|architect|tests|ui|auto>] [--fix <none|blockers-first|all>] [--check <cmd>] [--agent <inline|auto|name>] [--auto]

## Implementation

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- **Workflow-owned run (D97):** `/sp:dev-refactor` drives `refactor-pipeline.yaml` — the workflow owns
  frozen scope/focus, deterministic finding validation and merge, objective and taste gates, sealed
  approval, guarded apply, independent trusted check, verified rollback and the report. Existing
  flags keep their meaning and defaults; no new public flag or verb.
  - Omitted/`--agent inline` (default) runs the graph on the host executor:
    `spur workflow run refactor-pipeline.yaml --vars '{"description":"<description>","scope":"<path>","focus":"auto","fixPolicy":"none","checkCommand":"<trusted check>","auto":"false","mode":"interactive","executor":"host"}' --json`
    → perform each returned host work item through the backing skill → write the JSON receipt
    `.spur/run/<runId>/receipts/<state>.json` → `spur workflow continue <run-id> --answer-text <receipt-path> --json`
    until the run is terminal.
  - `--agent auto` or a named executor launches the same definition as a subprocess (omit the
    `executor` var, pass `agent`; headless mode is derived); no silent fallback and no recursive
    dispatch. Human approval pauses use the workflow's own HITL prompt.
  - Flag→var map: positional `<description>` → `description`; `--scope` → `scope` (omitted = recent
    changed paths relative HEAD); `--focus` → `focus` (`auto`, single lens, or comma list in operator
    order); `--fix` → `fixPolicy` (`none|blockers-first|all`); `--check` → `checkCommand` (explicit
    command verbatim, or below); `--auto` → `auto:"true"` (skips objective gates only; taste still
    pauses interactively and defers headless); `--agent` selects host interactive vs subprocess
    headless.
  - Omitted `--check` (wrapper-bound, no silent guessing): the wrapper resolves the bound project
    gate literal and passes it as `checkCommand` — the configured `qualityGateCmd` when a project
    binds one, otherwise resolve the CLI per `sp:spur-cli` for `${spurBin:-spur} self exec check` (Spur source:
    `bun apps/cli/src/index.ts self exec check`) when that gate is bound. With no bound gate the
    wrapper passes no command and resolve stops with `trusted-check-missing`; it never guesses a
    command or uses a model `verify` string as the trusted check.
  - Artifacts keep their paths and shapes: `.spur/run/<runId>-refactor-findings.json` (bare validated
    array) and `.spur/run/<runId>-refactor-report.md`. A green `--fix none` run writes both primary
    artifacts, performs zero edits and runs one trusted baseline check; a red baseline stops with
    the report only (findings artifact absent), applying and repairing nothing.
  - Design ownership: `docs/design/dev-refactor-command.md` (surface) and
    `docs/design/workflow-owned-refactor.md` (workflow contract).
- Backing skill: `Skill(skill="sp:code-refactoring", args="$ARGUMENTS")` — it supplies the semantic
  lens work item and the scoped patch-proposal work item; it never merges, gates, applies or rolls
  back on model authority.
