---
description: Dogfood an agent skill/command/CLI — drive it end-to-end with bounded auto-fix, self-monitor, and emit a comprehensive report
requires: [cli:spur, local-fs]
role: reviewer
argument-hint: "<testee> [--agent <inline|auto|name>] [--max-retry <n>] [--save] [--task] [--chain-follow] [--full]"
allowed-tools: ["Bash", "Read", "Write", "Edit", "Grep", "Glob", "Skill"]
---

# Dev Dogfood

Wraps the **sp:dogfood-testing** skill.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<testee>` | Skill / command / CLI to exercise end-to-end. | required |
| `--agent` `<inline\|auto\|name>` | **Testee-scoped** agent the testee runs under — forwarded into the testee invocation; the dogfood driver always runs in the current session. | omit (forward nothing) |
| `--max-retry` `<n>` | Max auto-fix retries per step. `0` = observe-only for the driver. Mandatory (as `0` or `N`) for pipeline-driving or mutating testees, including repair commands and review triage. | 2 |
| `--save` | Compatibility no-op; saving is now default. Retained until evidenced retirement. | off |
| `--task` | **Creates** a new review-template task for the findings (`spur task create --template review`) — it does not attach to or update the task under test. | off |
| `--chain-follow` | **Reads existing chained-leg evidence** (verdict artifacts, task-file diffs, review tables) after a chained leg completes, for attribution — it never executes the chained leg itself. Without it the driver stops at the testing boundary. | off |
| `--full` | Full report verbosity (all sections). | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-dogfood <testee> [--agent <inline|auto|name>] [--max-retry <n>] [--save] [--task] [--chain-follow] [--full]

## Implementation

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- **Host-only workflow wrapper (1639/1640).** The driver is always the host executor. Resolve the
  quoted `<testee>` verbatim (one argv token; never re-quote or split it) and normalize the **outer**
  single-dash aliases (`-max-retry`/`-agent`/`-save`/`-task`/`-full`/`-chain-follow` → their `--`
  forms). Validate an explicit `--max-retry` as a non-negative integer before dispatch and echo the
  normalized plan; an inner `--max-retry` inside the testee string never acknowledges the outer
  gate. `--agent` is **testee-scoped only**: forward it once into the testee invocation when the
  testee supports `--agent`; omit forwards nothing; an unsupported or conflicting forwarded flag is
  recorded as a finding and never forced. No driver executor routing and no new public flags.
- Start the graph and follow its host pauses:

  ```bash
  spur workflow run dogfood-pipeline.yaml --json --vars \
    '{"executor":"host","testee":"<raw testee>","maxRetry":"<n or empty>","testeeAgent":"<name or empty>","chainFollow":"<bool>","full":"<bool>","taskSink":"<bool>","proofWindow":"closed","profile":"standard","spurBin":"<spur bin>"}'
  ```

  Preflight admission, frozen plan/collision-safe report reservation, step cursor, bounded
  attempts/repairs, content-aware drift, @1.2 candidate certification and guarded dual publication
  belong to the graph (`spur agent dogfood-run --action …` transport). On a paused host work item:
  perform exactly the prompt (invoke the frozen testee once per authorized attempt — an independent
  top-level invocation, never a nested workflow run, never clearing `SPUR_WORKFLOW_RUN_ACTIVE`; or
  the bounded scoped driver repair), then write the JSON receipt
  `.spur/run/<runId>/receipts/<state>.json` and resume with
  `spur workflow continue <runId> --answer-text <receipt-path> --json` until `done` / `aborted` /
  `blocked`. Never re-run the whole pipeline per derived label and never duplicate a settled
  invocation.
- Semantic work-item guidance (planning labels, diagnosis, scoped repair, report narrative) is
  owned by the backing skill: `Skill(skill="sp:dogfood-testing", args="$ARGUMENTS")`.

