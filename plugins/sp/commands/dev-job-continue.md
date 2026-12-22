---
description: Continue an unfinished job from a handoff, or recover one stranded by an agent usage limit
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[--file <path>] [--handoff <path>] [--session <path>] [--agent <inline|auto|name>] [--auto]"
allowed-tools: ["Bash", "Read", "Write", "Edit", "Skill"]
---

# Dev Job Continue

Wraps the **sp:spur-dev** skill.

The single entry point for continuing a job. With `--file`, it resumes a `/sp:dev-job-dump` handoff.
Without it, it recovers a job whose agent stopped on a usage limit.

Recovery is for when a coding agent stops mid-job on a usage limit (for example a 5-hour quota window) and
the work should finish now instead of after the reset. The stranded session cannot run
`/sp:dev-job-dump` any more, so this command rebuilds the handoff from durable evidence: workflow
runs, the stranded session's transcript, Git and the corpus. It then continues the job through
job-resume. Run it from a session that still has quota.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--file <path>` | Existing job-dump handoff. When given, recovery reads it instead of rebuilding one. | omitted |
| `--handoff <path>` | Optional validated `spur.handoff/v1` twin for task routing. Read alongside the Markdown snapshot; create only when real feature/task context satisfies the schema. | `<file>.json` when present |
| `--session <path>` | Transcript (JSONL) of the stranded session. When omitted, use the most recent session for this repository. | latest |
| `--agent <inline\|auto\|name>` | Who finishes the job. `inline` continues in this session; `auto` or a name dispatches the recovered handoff to that agent. | inline |
| `--auto` | Continue without confirming the recovered handoff. Required approvals stay pending. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```text
/sp:dev-job-continue                              # in the healthy agent, e.g. a fresh Codex session
/sp:dev-job-continue --auto --agent codex         # from a session with quota, hand the rest to Codex
/sp:dev-job-continue --file .spur/run/job.md      # a pre-limit job-dump exists
spur agent run --agent codex "/sp:dev-job-continue --auto"   # from a shell, no live session needed
```

A session that has already hit its limit cannot process this command either. Run it in the agent
that will continue, or dispatch it from a shell with `spur agent run`.

## Implementation

Follow [job-continue](../skills/spur-dev/references/dev-operations.md#11c-job-continue): recover the stranded
job into a job-dump handoff, confirm it unless `--auto`, then continue through job-resume with the
selected agent.

Preserve the Markdown snapshot and validate any typed twin against the owning job-dump rules.
When `--agent` names a member, dispatch through `spur agent run`; the declared member path
routes through `A2aTaskService` (G82 1545/1549 R4). Pass `--handoff` only when a valid twin exists.

When the handoff carries an investigation payload, apply the [investigation continuation contract](../skills/spur-dev/references/investigation-continuation.md)
before dispatch: scope/source/artifact drift is reported, and incomplete evidence remains unverified.

Skill(skill="sp:spur-dev", args="job-continue $ARGUMENTS")
