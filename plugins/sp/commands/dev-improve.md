---
description: "Run one explicit bounded measured-improvement experiment over declared code or prompt/skill artifacts"
requires: [cli:spur, local-fs]
role: coder
argument-hint: "[--contract <path>] [--executor <host|auto|name>] [--resume <run-id>] [--dry-run]"
allowed-tools: ["Bash", "Read", "Edit", "Write", "Grep", "Glob", "Skill"]
---

# Dev Improve

Explicitly improve code or prompt/skill artifacts using a frozen experiment contract.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--contract <path>` | Prepared JSON or YAML experiment contract; omit when framing a new objective. | none |
| `--executor <host\|auto\|name>` | Current session or configured executor. | host |
| `--resume <run-id>` | Inspect and resume an existing safe host work item instead of starting a run. | none |
| `--dry-run` | Validate routing without invoking mutation or evaluation. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```text
/sp:dev-improve --contract experiment.json
/sp:dev-improve --contract experiment.json --executor auto
/sp:dev-improve --resume <run-id>
```

## Implementation

Invoke `Skill(skill="sp:measured-improvement", args="$ARGUMENTS")`. The skill owns objective framing,
contract preparation, executor selection, workflow execution and receipts. Ordinary task execution
never starts an optimization experiment automatically.

When the workflow invokes `--edit --phase <negative|candidate> --directory <path> --receipt <path>`,
perform only the skill's edit-stage procedure. Never recursively start a workflow from an edit stage.
