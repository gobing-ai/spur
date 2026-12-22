---
description: Simplify code for clarity without changing behavior — reduce complexity in recent changes (or a given scope), preserving behavior exactly
requires: [cli:spur, local-fs]
role: coder
argument-hint: "[<path-or-scope>] [--scope <recent|all|path>] [--check <cmd>] [--agent <inline|auto|name>] [--auto]"
allowed-tools: ["Bash", "Read", "Edit", "Skill"]
---

# Dev Simplify

Wraps the **sp:code-refactoring** workflow with the strict **sp:code-simplification** technique.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `[<path-or-scope>]` | Path or scope to simplify. | recent |
| `--scope` `<recent\|all\|path>` | Scope of the simplification pass. | recent |
| `--check` `<cmd>` | Validation command to iterate against. | project gate |
| `--agent` `<inline\|auto\|name>` | Who runs the model-bearing simplification. | omit |
| `--auto` | Skip objective HITL gates (taste gates: over-engineering removal & cross-file utility extraction still require approval). | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-simplify [<path-or-scope>] [--scope <recent|all|path>] [--check <cmd>] [--agent <inline|auto|name>] [--auto]

## Implementation

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- Resolve scope once: recent → omitted scope; all → `.`; an explicit path → `--scope <path>`.
  `--scope path` requires the positional path. Reject conflicting explicit scopes before analysis.
- For an initialized Spur project with a trusted verification command, translate the invocation to
  `Skill(skill="sp:code-refactoring", args="Simplification: preserve behavior exactly; reduce readability friction only. --fix all $RESOLVED_SCOPE_AND_FLAGS")`.
  Forward the supplied `--check`, `--agent`, and `--auto` unchanged. The skill drives
  `refactor-pipeline.yaml` and owns baseline, finding admission, approval, apply, check and rollback.
- The simplification intent allows only behavior-preserving edits. Cutting or breaking proposals
  remain suggestions. Over-engineering removal and cross-file consolidation require explicit
  taste approval, including under `--auto`.
- Outside an initialized project, use `Skill(skill="sp:code-simplification", args="$ARGUMENTS")`
  with the operator's trusted native verification command. If no reliable check is available,
  report the identified opportunities and missing check before mutation. A failed workflow never
  falls back to unguarded editing.

