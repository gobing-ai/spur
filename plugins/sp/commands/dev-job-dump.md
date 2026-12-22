---
description: Dump remaining work to a Markdown handoff file
requires: [cli:spur, local-fs]
role: scribe
argument-hint: "--file <path>"
allowed-tools: ["Bash", "Read", "Write", "Skill"]
---

# Dev Job Dump

Wraps the **sp:spur-dev** skill.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--file <path>` | Markdown file to write or refresh with the current job handoff. | required |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-job-dump --file <path>

## Implementation

Follow [job-dump](../skills/spur-dev/references/dev-operations.md#11a-job-dump), using the shared
handoff template to capture the current job and its remaining work. Run no quality gate
(`spur self exec autofix|check|lint`, typecheck, tests); copy existing gate results or write `not run`.

Skill(skill="sp:spur-dev", args="job-dump $ARGUMENTS")

Always write the Markdown snapshot. When the job has a real feature ID and task context, also
write `<path>.json` using the schema and validation rules in the owning job-dump reference.
The `spur.handoff/v1` schema requires `runId`, `featureId`, `ready[]`, `recommendedNext`
(`workflow`, string-valued `vars`, and `command`), `summary`, and `autoEligible`.
Without that context, report that the typed twin is unavailable; never fabricate IDs. The
receiving continuation reads the Markdown for authorization and execution context as well as
any validated JSON twin for task routing.

For an investigation job, preserve the [investigation continuation contract](../skills/spur-dev/references/investigation-continuation.md)
in the snapshot and, when the typed twin exists, its additive `investigation` payload.
