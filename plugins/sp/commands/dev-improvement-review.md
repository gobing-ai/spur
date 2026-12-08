---
description: "Review supplied evidence, freeze exact bounded edits and native checks, and require explicit operator decisions before routing work"
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[<report-path> --source <producer>] [--sidecar <path>] [--feature <id>] [--run-id <run-id> --review <review-id> --decisions <path>] [--json]"
allowed-tools: ["Bash", "Read", "Write", "Grep", "Glob", "Edit", "Skill", "AskUserQuestion"]
---

# Dev Improvement Review

`/sp:dev-improvement-review` delegates to `sp:improvement-review` for daily history reports,
artifact audits, session reviews and other named evidence producers with stable finding anchors.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<report-path>` | Validated evidence report. Required when starting a review. | none |
| `--source <producer>` | Named producer, such as history-anatomy or spur-doctor. Required when starting. | none |
| `--sidecar <path>` | Optional typed proposals; absent/malformed data remains a visible ingestion gap. | none |
| `--feature <id>` | Existing feature for accepted complex work's one meta task. | none |
| `--run-id <run-id>` | Exact existing workflow to inspect/continue; required with decisions. | none |
| `--review <review-id>` | Exact persisted `--review` identity matching that run; required with decisions. | none |
| `--decisions <path>` | Operator-selected JSON containing reviewId and every actionKey, sealed fingerprint and approved/rejected/deferred disposition. Requires run-id and review. | none |
| `--json` | Emit the review/continuation result as JSON. | off |

See the [shared flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```text
/sp:dev-improvement-review .spur/reports/audit.md --source spur-doctor --sidecar .spur/run/proposals.json
/sp:dev-improvement-review --run-id <run-id> --review <review-id> --decisions .spur/run/decisions.json
```

## Implementation

Invoke `Skill(skill="sp:improvement-review", args="$ARGUMENTS")`. The skill owns stage routing,
operator interaction and the existing workflow transport. This thin command never approves, mutates,
starts an experiment or creates a task on its own. Unsupported decision shorthand is rejected;
there is one decision transport, using run-id, review and the fingerprint-bearing decisions file.

The [host stage procedure](../skills/improvement-review/references/stages.md) defines exact JSON
and continuation steps. Internal dispatch uses `--stage triage|plan|approval --receipt <path> --run-id <id>`;
these private work-item arguments use receipt paths. Public review always means reviewId.
A supplied decisions file is processed only for its exact paused approval work item, never the latest
matching review. A scheduled job or automatic profile supplies no operator decision.
