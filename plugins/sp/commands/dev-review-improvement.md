---
description: "Triage today's daily improvement report (fix simple/doc findings, task the rest), or review supplied evidence with explicit per-action decisions"
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[<report-path> --source <producer>] [--sidecar <path>] [--feature <id>] [--run-id <run-id> --review <review-id> --decisions <path>] [--json]"
allowed-tools: ["Bash", "Read", "Write", "Grep", "Glob", "Edit", "Skill", "AskUserQuestion"]
---

# Dev Review Improvement

`/sp:dev-review-improvement` delegates to `sp:improvement-review` for daily history reports,
artifact audits, session reviews and other named evidence producers with stable finding anchors.

With no arguments it runs the **Daily default**: triage today's report from the `daily-improvement-review`
scheduler job, apply simple code corrections and pure documentation fixes directly, and land the
rest in right-sized tasks. The bare invocation is your standing decision for that one review.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<report-path>` | Validated evidence report. Required when starting a review from a named report. | daily default |
| `--source <producer>` | Named producer, such as history-anatomy or spur-doctor. Required with a report path. | history-anatomy |
| `--sidecar <path>` | Optional typed proposals; absent/malformed data remains a visible ingestion gap. | none |
| `--feature <id>` | Existing feature for accepted complex work's one meta task. | none |
| `--run-id <run-id>` | Exact existing workflow to inspect/continue; required with decisions. | none |
| `--review <review-id>` | Exact persisted `--review` identity matching that run; required with decisions. | none |
| `--decisions <path>` | Operator-selected JSON containing reviewId and every actionKey, sealed fingerprint and approved/rejected/deferred disposition. Requires run-id and review. | none |
| `--json` | Emit the review/continuation result as JSON. | off |

See the [shared flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```text
/sp:dev-review-improvement
/sp:dev-review-improvement .spur/reports/audit.md --source spur-doctor --sidecar .spur/run/proposals.json
/sp:dev-review-improvement --run-id <run-id> --review <review-id> --decisions .spur/run/decisions.json
```

## Implementation

Invoke `Skill(skill="sp:improvement-review", args="$ARGUMENTS")`. The skill owns stage routing,
operator interaction and the existing workflow transport. This thin command never approves, mutates,
starts an experiment or creates a task on its own; the skill's Daily default section owns the
bare-invocation policy. Unsupported decision shorthand is rejected;
there is one decision transport, using run-id, review and the fingerprint-bearing decisions file.

The [host stage procedure](../skills/improvement-review/references/stages.md) defines exact JSON
and continuation steps. Internal dispatch uses `--stage triage|plan|approval --receipt <path> --run-id <id>`;
these private work-item arguments use receipt paths. Public review always means reviewId.
A supplied decisions file is processed only for its exact paused approval work item, never the latest
matching review. A scheduled job or automatic profile supplies no operator decision.
