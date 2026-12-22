---
description: Deprecated one-release redirect — use `/sp:dev-job-continue --file <path>`
requires: [cli:spur, local-fs]
role: planner
argument-hint: "--file <path>"
allowed-tools: ["Bash", "Read", "Write", "Edit", "Skill"]
---

# dev-job-resume (deprecated redirect)

**Deprecated.** Continuing a job has one entry point: `/sp:dev-job-continue`. With `--file` it
resumes a job-dump handoff exactly as this command did; without it, it recovers a job stranded by an
agent usage limit. The `sp:spur-dev` operation (`job-resume`) this command dispatches is unchanged.
Remove this redirect after one release.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--file <path>` | Markdown handoff file to read before continuing the remaining work. | required |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-job-resume --file <path>

Prefer `/sp:dev-job-continue --file <path>`.

## Implementation

Follow [job-resume](../skills/spur-dev/references/dev-operations.md#11b-job-resume): validate the
handoff against current state, then continue through the existing owner of the recorded operation.

Investigation handoffs additionally follow the [investigation continuation contract](../skills/spur-dev/references/investigation-continuation.md).

Skill(skill="sp:spur-dev", args="job-resume $ARGUMENTS")
