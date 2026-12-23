---
description: Generate changelog from git commits
requires: [cli:spur, local-fs]
role: scribe
argument-hint: "[<file>] [--since <tag|commit>] [--until <tag|commit>] [--version <version>]"
allowed-tools: ["Bash", "Read", "Edit"]
---

# Dev Changelog

Implements an inline procedure — see [dev-operations.md](../skills/spur-dev/references/dev-operations.md#8-changelog) for the authoritative reference.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<file>` | Optional positional target (e.g. `CHANGELOG.md`); the new section is inserted above its newest release. | stdout |
| `--since` `<tag\|commit>` | Start of the commit range. | latest tag |
| `--until` `<tag\|commit>` | End of the commit range. | HEAD |
| `--version` `<version>` | Override the detected release version. | detected |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-changelog [<file>] [--since <tag|commit>] [--until <tag|commit>] [--version <version>]

## Implementation

Follow the inline procedure in [dev-operations.md](../skills/spur-dev/references/dev-operations.md#8-changelog) (changelog). Freeze the selected Git revisions before collecting commit evidence, and redact sensitive subjects through the dedicated `change-set-secrets` rule preset (a result without a verdict stops). This docs-only generator runs no quality gates (`spur self exec autofix|check|lint`, typecheck, tests) — the dedicated evidence screen is not a gate. Verify every claim bullet with a URL or resolving repo `path:line` anchor in its `<!-- src: … -->` comment and recheck those anchors before writing. Derive `· confidence: <level>` from anchor resolution: `HIGH` for all resolving `path:line` beyond line 1, `MEDIUM` for all resolving with whole-file or URL evidence, `LOW` otherwise. Every downstream project performs this self-check; the Spur source checkout additionally exercises it through its repository-wide changelog confidence tests (ADR-144).

