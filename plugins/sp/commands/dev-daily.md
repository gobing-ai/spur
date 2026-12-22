---
description: "Generate a daily summary report from agent usage data, git history, and notes"
requires: [cli:spur, local-fs]
role: scribe
argument-hint: "[--date <YYYY-MM-DD>] [--dry-run] [--output <path>] [--all-projects] [--no-git] [--no-ccusage]"
allowed-tools: ["Bash", "Read"]
---

# Dev Daily

Runs the daily-summary generator — see [daily-summary/SKILL.md](../skills/daily-summary/SKILL.md) for the authoritative procedure. `sp:daily-summary` is `disable-model-invocation`, so it cannot be fired via the Skill tool; this command runs its script directly.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `--date` `<YYYY-MM-DD>` | Report date. | today |
| `--dry-run` | Render without writing files. | off |
| `--output` `<path>` | Output directory for the report. | configured |
| `--all-projects` | Add registered-project status and today's event counts. | off |
| `--no-git` | Skip git-history aggregation. | off |
| `--no-ccusage` | Skip ccusage aggregation. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-daily [--date <YYYY-MM-DD>] [--dry-run] [--output <path>] [--all-projects] [--no-git] [--no-ccusage]

`--all-projects` adds a **Projects** section: every registered project's status (`ok`, `stopped`,
`unreachable`, `gateway-down`, `remote-not-proxied`) plus today's event counts and the five latest
events, read through the one-port gateway. Stopped projects are never requested (a gateway read would
start them), and it is today-only — combining it with a past `--date` is a usage error.

## Implementation

Run the generator per [daily-summary/SKILL.md](../skills/daily-summary/SKILL.md): `spur history summary $ARGUMENTS`.
