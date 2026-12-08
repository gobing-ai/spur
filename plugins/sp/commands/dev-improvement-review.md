---
description: "Run a reusable Improvement Review over a supplied evidence report; require explicit per-action approval before direct fixes or task handoff"
requires: [cli:spur, local-fs]
role: planner
argument-hint: "<report-path> [--source <history-anatomy|spur-doctor|other>] [--sidecar <path>] [--feature <id>] [--review <review-id>] [--approve <action-key>] [--reject <action-key>] [--json]"
allowed-tools: ["Bash", "Read", "Write", "Grep", "Glob", "Edit", "Skill", "AskUserQuestion"]
---

# Dev Improvement Review

`/sp:dev-improvement-review` routes a supplied evidence report through
`sp:improvement-review`. It is reusable for daily history-anatomy reports, artifact audits,
session reviews and other evidence producers that can provide stable finding keys and anchors.

## Arguments

| Argument | Description | Default |
| --- | --- | --- |
| `<report-path>` | Validated report or workflow receipt naming the report. | required |
| `--source` | Producer identity (`history-anatomy`, `spur-doctor`, or another named producer). | required |
| `--sidecar` | Optional typed proposal sidecar; malformed/absent input is recorded as an ingestion gap. | none |
| `--feature` | Existing feature for one accepted complex-work meta task. | none |
| `--review <review-id>` | Persisted review receipt that owns the approval/rejection identity. Required with an action decision. | none |
| `--approve <action-key>` | Explicitly approve one exact action identity. Repeatable. | none |
| `--reject <action-key>` | Explicitly reject one exact action identity. Repeatable. | none |
| `--json` | Emit the review receipt as JSON. | off |

## Usage

```text
/sp:dev-improvement-review .spur/reports/2026-12-08-history-anatomy.md --source history-anatomy
/sp:dev-improvement-review .spur/reports/audit.md --source spur-doctor --sidecar .spur/run/a-proposals.json --json
```

## Implementation

Invoke `Skill(skill="sp:improvement-review", args="$ARGUMENTS")`. The skill owns evidence
validation, stable-key reconciliation, explicit approval, stale-target checks, bounded direct-fix
routing and the single-task handoff. Every approval/rejection must name a persisted `--review`
receipt and the complete identity tuple (or fingerprint) for the action; `--approve <action-key>`
alone must fail rather than bind the latest matching action. This command never approves, mutates,
starts an experiment or creates a task on its own. It does not reinterpret raw history; for a
history source, run the existing `sp:history-anatomy` producer first.

The daily scheduler invokes the durable `improvement-review` workflow after the literal history
import chain. A scheduled run may prepare a review and pause; it must not inherit task-pipeline
`profile=auto` or DecisionMaker consent.
