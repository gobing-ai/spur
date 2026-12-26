---
description: "Review the active coding-agent session immediately: summarize outcomes, distinguish resolved and open issues with evidence, and propose bounded improvements. With --fix auto (alias --triage): apply pure-doc / one-to-two-line fixes inline, then file remaining findings as one or more implement-ready tasks. With --fix all: fix every actionable finding inline and file no task. Triggers: review this session, session wrap-up, immediate retrospective, what happened, what was resolved, triage findings"
requires: [cli:spur, local-fs]
role: reviewer
argument-hint: "[<focus>] [--fix <none|auto|all>] [--triage]"
allowed-tools: ["Bash", "Read", "Grep", "Glob", "Skill"]
---

# Dev Review Session

Wraps the **sp:session-review** skill for a lightweight review of the active host session. By
default it is report-only: current conversation plus read-only repository evidence, run inline so
the session context is preserved — no workflow launch, history import, task creation, or
remediation. With `--fix auto`, it first triages the findings, then applies direct fixes (pure
documentation work and one-to-two-line fixes) inline and files everything remaining as one or more
implement-ready tasks for further fixing; `--triage` is an alias of `--fix auto`. With `--fix all`,
it fixes actionable findings inline and files no task. In a Spur checkout (including `spur-new`),
handle each issue once without a second prompt. In other projects, finish local fixes first and
ask once before editing a separate Spur checkout for confirmed Spur defects.
The result includes a non-overlapping time breakdown —
work time, operator wait, tool calls and tokens (total / non-cached) per stage, measured from the host transcript by
`spur history timeline` — with durations in `M:SS` or `H:MM:SS` form and `n/a` only when that
measurement is unavailable. The transcript resolves from `--transcript`, else
`CLAUDE_CODE_SESSION_ID`, then `PI_SESSION_FILE`, then `CODEX_SESSION_ID`, as resolved by
`spur history timeline`. A pi `<skill name="…">` wrapper row is the operator's `/skill` invocation and opens a segment
rendered `/<name> <args>` (or `/<name>` argument-less), never an injected body.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `[<focus>]` | Optional question or operation to emphasize without excluding material session outcomes. | full active session |
| `--fix` `<none\|auto\|all>` | Remediation after the report. `none`: report-only. `auto`: bucket findings → apply pure-doc / 1–2-line fixes inline → file the remainder as one or more implement-ready tasks. `all`: fix every actionable finding inline, file no task. | none |
| `--triage` | Alias of `--fix auto`; an explicit `--fix` wins when both are passed. | off |

For shared semantics, see the `sp:spur-dev` skill’s `../skills/spur-dev/references/flag-glossary.md`.

## Usage

```
/sp:dev-review-session
/sp:dev-review-session "why the verification loop repeated"
/sp:dev-review-session --fix auto        # same as --triage
/sp:dev-review-session --fix all
/sp:dev-review-session "F95 findings" --triage
```

## Implementation

Invoke the skill directly in the active host session; do not delegate to a subagent or subprocess.

```
Skill(skill="sp:session-review", args="$ARGUMENTS")
```
