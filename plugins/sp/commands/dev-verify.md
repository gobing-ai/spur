---
description: Verify a task against its requirements and Acceptance Criteria — traceability check producing a PASS/PARTIAL/FAIL verdict with evidence
requires: [cli:spur, local-fs]
role: reviewer
argument-hint: "[<wbs>] [--all] [--tasks <selector>] [--feature <id>] [--agent <inline|auto|name>] [--fix <none|blockers-first|all>] [--focus <lens>] [--bdd] [--auto] [--force] [--next] [--json] [--skip-shippable] [--worktree [<name>]]"
allowed-tools: ["Bash", "Read", "Skill"]
---

# Dev Verify

Wraps the **sp:code-verification** skill.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<wbs>` | Task WBS to verify. Exclusive with `--all`. | required unless `--all` |
| `--all` | Batch scope: verify every task in the resolved set, one verdict per task plus a batch summary (the former `/sp:dev-verify --all`). Exclusive with `<wbs>`. | off |
| `--tasks` `<selector>` | Batch selector. Requires `--all`. | — |
| `--feature` `<id>` | Batch selector sugar. Requires `--all`. | omitted |
| `--json` | Emit the batch report as structured JSON. | off |
| `--worktree` `[<name>]` | Run the batch in an isolated worktree. Requires `--all`. | off |
| `--agent` `<inline\|auto\|name>` | Who runs the model-bearing verification. | omit |
| `--fix` `<none\|blockers-first\|all>` | Remediate findings and repairable gate failures before the final verdict. | none |
| `--focus` `<lens>` | Verification lens. | omitted |
| `--bdd` | Run BDD scenarios. | off |
| `--auto` | Skip objective HITL gates. | off |
| `--force` | Re-run even if already verified. | off |
| `--next` | Hand off to the next-router on success. | off |
| `--skip-shippable` | Compatibility alias for --skip-shipable; skip the shippable gate. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```
/sp:dev-verify <wbs> [--agent <inline|auto|name>] [--fix <none|blockers-first|all>] [--focus <lens>] [--bdd] [--auto] [--force] [--next] [--skip-shippable]
```

**Shippable readiness** (feature-level): when `--fix all` and the task has a `feature_id`, the
skill runs `spur feature check <id> --as done --strict` after the per-task verdict and emits `Shippable: PASS|FAIL|N/A`.
Default **on** with `--fix all`. Opt out only with **`--skip-shippable`** (alias `--skip-shipable`).
See `sp:code-verification` § Shippable readiness gate.

## Implementation

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- **Batch scope (`--all`, task 1390):** `--all` dispatches the former `dev-verify --all` operation —
  `Skill(skill="sp:spur-dev", args="verifyall $ARGUMENTS-without---all")`, whose inner per-task leg is
  `verify`, plus the same once-after-the-batch shippable gate. Every former `dev-verify --all` flag keeps its
  meaning; `--all` and `<wbs>` are mutually exclusive.
- Single task: `Skill(skill="sp:code-verification", args="verify $ARGUMENTS")`
- Execute the fix pass before evaluating the stop condition. With `--fix all`, start verification
  immediately and continue in the same invocation through repair of actionable findings and
  failed required gates, targeted checks, and the final gate/verdict. A known red gate triggers
  remediation under this flag. Do not return a plan, a preliminary verdict, or a request to
  rerun the command when an authorized repair is available. See the backing skill's fix pass.

**Flags:**

`--next` advances only after the **final** per-task verdict and required gate evidence are green.
The normal `testing → done` transition runs before applicable feature shippability checks; then
hand off to `sp:next-router`. A final PARTIAL/FAIL or a genuine blocker halts progression after the
selected fix policy has been applied. `--force` re-verifies terminal tasks without reopening them;
`--auto` skips objective HITL prompts, subject to the existing permission boundaries.
