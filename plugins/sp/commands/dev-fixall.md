---
description: Fix all lint, type, and test errors systematically across the working tree
requires: [cli:spur, local-fs]
role: coder
argument-hint: "[<validation-command>] [--max-retry <n>] [--scope <path>] [--gate-log <path>] [--findings <anchors>]"
allowed-tools: ["Bash", "Read", "Write", "Edit", "Grep", "Glob"]
---

# Dev Fixall

Wraps the **sp:quality-gate-remediation** focused repair skill through the workflow-owned standalone
gate (`fixall-pipeline.yaml`) or the parent pipeline's repair-only leaf. The authoritative contract
is [dev-operations.md](../skills/spur-dev/references/dev-operations.md#10-fixall) (§10 fixall).

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `[<validation-command>]` | Trusted validation command to gate against, verbatim (spaces/quotes preserved). | project gate |
| `--max-retry` `<n>` | Max repair attempts for a standalone run (`0` disables repair). | 3 |
| `--scope` `<path>` | Limit repairs to a file or directory (repo-root relative; escapes rejected). | entire working tree |
| `--gate-log` `<path>` | Repair-only leaf signal (parent `remediate` hop): read the complete captured log and its anchors first; run **no** standalone workflow and **no** full gate. A missing/unreadable log blocks. | none |
| `--findings` `<anchors>` | Space-separated `file:line` anchors. With `--gate-log` they are the authoritative failing set; alone they seed the standalone diagnosis and the final gate is still required. Empty anchors are valid. | none |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

`/sp:dev-fixall [<validation-command>] [--max-retry <n>] [--scope <path>] [--gate-log <path>] [--findings <anchors>]`

## Implementation

- **Host default:** the inline host executor is the only surface for this command (no `--agent`/`--auto` selector, no silent subprocess fallback).
- **Semantic repair skill:** [quality-gate-remediation](../skills/quality-gate-remediation/SKILL.md)
  owns diagnosis and scope-safe edits. This command owns entry routing only; no new public flags or
  verbs exist (no `--agent`, no `--auto`, no `--next` handoff).
- **Repair-only leaf (`--gate-log <path>` present).** This is the parent pipeline signal (task-pipeline
  `remediate` hop). Block on a declared-but-missing/unreadable log without edits. Read the complete
  log first: `--findings` names the authoritative anchors; an empty anchor list or a previously
  green log carrying appended non-PASS review evidence is valid input to diagnose. Apply the focused
  skill for scoped fixes and targeted checks only — **no standalone workflow start and no full gate**.
  Return changed paths, the actual targeted commands/exits and unresolved findings to the parent;
  the parent `gate` recheck is the deciding run. Respect the parent `stop` decision and the task
  `mutationPolicy`.
- **Standalone (`--gate-log` absent).** Drive `fixall-pipeline.yaml` through the existing host
  run/continue surface (default host executor, no silent subprocess fallback, no recursive dispatch):
  `spur workflow run fixall-pipeline.yaml --vars '{"executor":"host","validationCommand":"<cmd>","scope":"<scope>","maxRetry":"<n>","initialFindings":"<anchors>"}' --json`
  → perform the returned `repair` work item through the focused skill → write the work-item JSON
  receipt to `.spur/run/<runId>/receipts/<state>.json` and `spur workflow continue <run-id> --answer-text <receipt-path> --json`. Flag→var map:
  positional validation command → `validationCommand`; `--max-retry` → `maxRetry`;
  `--scope` → `scope`; `--findings` → `initialFindings`. `--findings` alone seeds the diagnosis; the
  graph's `gate`/`recheck` states own the final authoritative gate. Healthy input runs the gate once
  with zero repair dispatch; the report is `.spur/run/<runId>-fixall-report.md` plus the summary JSON.
- Run the workflow’s bound `${spurBin}` inside the execution tree. For manual checks follow
  `sp:spur-cli` resolution. Use `bun apps/cli/src/index.ts` in Spur’s own source tree and the
  project-resolved or installed `spur` downstream.
