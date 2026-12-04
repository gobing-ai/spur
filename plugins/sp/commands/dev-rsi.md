---
description: "Inspect Spur's retained evolution inventory and historical RSI evidence; the automatic mutation cycle is retired"
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[list|triage]"
allowed-tools: ["Bash", "Read", "Grep", "Glob"]
---

# Dev RSI

`/sp:dev-rsi` is a read-only inventory and triage surface. The historical `rsi-loop.yaml` remains
for receipt and settlement compatibility, but its `evolution.cycle` action deliberately returns
`evolution-not-configured` (I626). This command does not start automatic mutation and does not
promise a live RSI/GEPA loop.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `[list\|triage]` | Inventory current evolution state or inspect historical receipts. | list |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```
/sp:dev-rsi                 # inventory surviving evolution state and retired-cycle evidence
/sp:dev-rsi list            # same read-only inventory
/sp:dev-rsi triage          # inspect the latest retained receipt without starting work
```

For an explicit experiment over code or prompt/skill files, use `/sp:dev-improve` and the
`measured-improvement` workflow. It is a separate opt-in protocol with a frozen file set,
negative-control calibration, bounded candidate evaluation, and durable receipts; it does not
reactivate this retired evolution cycle.

## Implementation

Use the [workflow CLI reference](../skills/spur-cli/references/workflows.md) and parse JSON output.
`rsi-loop` is opt-in: it ships in the `workflows-optional` folder beside the shared `workflows` layer. Register
that folder under `workflows.paths` (`.spur/config.yaml` or `~/.config/spur/config.yaml`) first;
only the bare name `rsi-loop` resolves from a registered layer — `rsi-loop.yaml` does not (ADR-113).

Use the installed CLI, or the source-local CLI when operating in the Spur checkout:

```bash
spur agent doctor --json
spur workflow validate rsi-loop --json
spur workflow proposals --status queued --json
spur workflow memory --json
```

Report queued proposals, SIM memory/cooldowns, open Canary Watches, retained snapshots/lanes and
the latest cycle receipt. If the cycle is invoked for compatibility or settlement, report the
`evolution-not-configured` skip as the outcome; do not describe it as a completed mutation cycle.

Never edit Tier-3 files, auto-promote a lane, or raw-write task/feature corpus files from this
command. Normal task gates and review own any adoption of an explicit measured-improvement winner.
