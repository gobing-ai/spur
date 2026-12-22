---
description: Initialize a new Spur project — scaffold config + docs, then customize for this project's stack and scope
requires: [cli:spur, local-fs]
role: scribe
argument-hint: "[--name <name>] [--minimal] [--force]"
allowed-tools: ["Bash", "Read", "Write", "Skill"]
---

# Spur Init

Wraps **spur self init** (deterministic scaffold) + **sp:doc-evolve** (project customization).

## Usage

/sp:spur-init [--name <name>] [--minimal] [--force]

## Implementation

```bash
spur self init --json $ARGUMENTS
```
- Parse the JSON envelope once and retain it as `scaffoldResult`; summarize its created/skipped files in one block.
- Exit on scaffold failure. With `--minimal`, stop after the scaffold summary. Otherwise customize
  only the available document scaffold: `Skill(skill="sp:doc-evolve", args="customize --project <scaffoldResult.project>")`.
  Reuse the retained project value; do not rerun init or replay its create/exists transcript.
