---
description: "Run one bounded measured-improvement experiment from a goal, reusable profile or explicit contract"
requires: [cli:spur, local-fs]
role: coder
argument-hint: "[goal] [--target <file>] [--profile <id>] [--overrides <json-object>] [--contract <path>] [--executor <host|auto|name>] [--resume <run-id>] [--proposal <id>] [--measurement-context <path>] [--record-outcome <path>] [--dry-run]"
allowed-tools: ["Bash", "Read", "Edit", "Write", "Grep", "Glob", "Skill"]
---

# Dev Improve

Explicitly improve code or prompt/skill artifacts from an authorized goal, a typed profile request or
an unchanged experiment contract. Preparation never adopts a candidate or bypasses measurement.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `goal` | Positional objective interpreted by the skill against real project evidence. | none |
| `--target <file>` | Editable project file; repeatable, with no directory/glob expansion. | none |
| `--profile <id>` | Bundled `code-latency`, `code-peak-rss`, `loaded-skill-behavior` or `structured-prompt` profile; usable with or without a goal. | inferred for a goal only when unambiguous |
| `--overrides <json-object>` | Typed `{defaults?,bindings?}` overrides; numeric values stay numeric. | none |
| `--contract <path>` | Existing JSON/YAML contract; rejects goal, profile, target and overrides inputs. | none |
| `--proposal <id>` | Bind an existing `queued`/`evaluating` proposal to this experiment; never a default, never an adoption. | none |
| `--record-outcome <path>` | Record-only mode: validate one evidence file and record the decision atomically; refuses goal/profile/contract/edit inputs and never edits source. | none |
| `--measurement-context <path>` | JSON/YAML measurement context v1 (metric/direction/unit/aggregation/evaluator/inputs); required with `--proposal`, refused when it conflicts with the resolved experiment. | none |
| `--executor <host\|auto\|name>` | Current session or configured executor. | host |
| `--resume <run-id>` | Resume frozen evidence; rejects new semantic goal/profile/target/contract/override inputs. | none |
| `--dry-run` | Validate routing without preparing artifacts, mutation or evaluation. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```text
/sp:dev-improve Reduce hot-path latency --target src/hot-path.ts --profile code-latency --overrides '{"defaults":{"minGain":0.05},"bindings":{"tuningCases":"cases/tuning.json","finalCases":"cases/final.json"}}'
/sp:dev-improve --profile structured-prompt --target prompts/system.md --overrides '{"defaults":{"minGain":0.1},"bindings":{"tuningCases":"cases/tuning.json","finalCases":"cases/final.json","execution":{"command":"bun","args":["bridge.mjs"],"identity":"bridge@1"}}}'
/sp:dev-improve --contract experiment.json --executor auto
/sp:dev-improve --resume <run-id>
```

A complete authorized goal/profile request has no routine confirmation. The skill asks only for a
missing consequential objective, target, gain or binding; unavailable measurement is not a repair
request. Ready preparation is followed by the visible baseline and negative-control qualification.

## Implementation

Invoke `Skill(skill="sp:measured-improvement", args="$ARGUMENTS")`. The skill owns goal interpretation,
typed profile preparation, executor selection, workflow execution and receipts. It does not implement
a deterministic natural-language parser or another model platform. Ordinary task execution never
starts an optimization experiment automatically.

When the workflow invokes `--edit --phase <negative|candidate> --directory <path> --receipt <path>`,
perform only the skill's edit-stage procedure. Private edit mode never prepares or starts a workflow;
never recursively dispatch `/sp:dev-improve` from an edit stage.
