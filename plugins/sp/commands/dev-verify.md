---
description: Verify a task against its requirements and Acceptance Criteria — traceability check producing a PASS/PARTIAL/FAIL verdict with evidence
requires: [cli:spur, local-fs]
role: reviewer
argument-hint: "[<wbs>] [--all] [--tasks <selector>] [--feature <id>[,<id>]] [--agent <inline|auto|name>] [--fix <none|blockers-first|all>] [--focus <lens>] [--bdd] [--auto] [--force] [--next] [--json] [--skip-shippable] [--worktree [<name>]]"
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
| `--feature` `<id>[,<id>]` | Union of comma-separated feature IDs. Requires `--all`. | omitted |
| `--json` | Emit the batch report as structured JSON. | off |
| `--worktree` `[<name>]` | Run the batch in an isolated worktree. Requires `--all`. | off |
| `--agent` `<inline\|auto\|name>` | Who runs the model-bearing verification. | omit |
| `--fix` `<none\|blockers-first\|all>` | Remediate findings and repairable gate failures before the final verdict. | none |
| `--focus` `<lens>` | Verification lens. | omitted |
| `--bdd` | Run BDD scenarios. | off |
| `--auto` | Skip objective HITL gates. | off |
| `--force` | Re-run even if already verified. | off |
| `--next` | Advance task and applicable feature lifecycle on final success. | off |
| `--skip-shippable` | Compatibility alias for --skip-shipable; skip the shippable gate. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```
/sp:dev-verify <wbs> [--agent <inline|auto|name>] [--fix <none|blockers-first|all>] [--focus <lens>] [--bdd] [--auto] [--force] [--next] [--skip-shippable]
```

**Shippable readiness** (feature-level): when `--fix all` and the task has a `feature_id`, the
skill runs `spur feature check <id> --as done --strict` after the per-task verdict and emits `Shippable: PASS|FAIL|N/A`.
With `--next`, a final strict PASS also advances the feature to done through the guarded CLI.
Default **on** with `--fix all`. Opt out only with **`--skip-shippable`** (alias `--skip-shipable`).
See `sp:code-verification` § Shippable readiness gate.

## Implementation

- Apply the [inline-default execution-surface contract](../skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- **Workflow-owned run (D67):** single-task verify and every frozen batch WBS drive `verify-pipeline.yaml` through `sp:spur-dev` (`verify` operation). Omitted/`--agent inline` runs the graph on the host executor (`spur workflow run verify-pipeline.yaml --vars '{"wbs":"<wbs>","executor":"host",…}'` → work item → write its receipt to `.spur/run/<runId>/receipts/<state>.json` → `spur workflow continue <run-id> --answer-text <receipt-path> --json`); `--agent auto` or a named executor launches the same definition as a subprocess (no silent fallback, no recursive dispatch). Flag→var map: `--fix`→`fixPolicy` (`none|blockers-first|all`), `--focus`→`focus`, `--bdd`→`bdd:"true"`, `--force`→`force:"true"`, `--next`→`next:"true"`, `--auto`→`profile:"auto"`, `--skip-shippable`/`--skip-shipable`→`skipShippable:"true"`; selector precedence, scope, scope inventory, terminal/force no-op and JSON output stay with the caller.
- **Batch (`--all`):** validate that every explicitly selected feature exists before freezing the union. Each frozen WBS runs `verify-pipeline.yaml` with `shipMode:"batch-deferred"` (the per-WBS graph never runs the feature check), then the batch coordinator runs **one** strict shippability pass per explicitly selected feature after all legs (`spur feature check <id> --as done --strict`) and rolls the per-task rows up through `spur task verifyall-aggregate --from-file <batch-input.json> --json` — NOT-STARTED excluded from the ordinary verification rollup, all-NOT-STARTED → `UNKNOWN`, explicit feature union → per-feature ship verdicts and aggregate PASS only if all PASS; mixed implicit WBS context → `Shippable: N/A`, shippable FAIL forces at least `PARTIAL`.
- **Freshness and incremental review:** before launching a completed task, run `spur task preflight <wbs> --operation verify --json` (with `bdd=true` in the environment for `--bdd`). `VERIFIED` is a reusable full PASS with current tree, planning/dependency and gate evidence; report it as PASS without a new model query. `STALE` (including absent legacy evidence) launches verification. `--force` always requests a fresh semantic audit. On repair, use the previous typed cert and actual gate-tree delta to concentrate review on affected rows/callers; every MET row still needs current evidence, with full re-review if scope is uncertain.
- **Integrated acceptance:** for explicit feature scope, audit shared boundaries and feature-level acceptance proofs once on the landed tree, including browser/service entry-point evidence when applicable. Reuse task-level proofs; repair actionable integration findings and recertify affected WBS before strict ship checks.
- **Completion mode:** the explicit combination `--force --focus all --fix all --next`
  authorizes completing implement-ready selected tasks before verification. Follow
  [Step 2](../skills/code-verification/SKILL.md#step-2--status-guard) and the
  [batch procedure](../skills/spur-dev/references/dev-operations.md#3a-verifyall).
  Consume the workflow's final result, including failed certification or ship outcomes
  accompanying a canonical task PASS. Continue within the repair bounds until cleared or a
  concrete blocker remains. Never stop at an intermediate PARTIAL/FAIL.
- **Review mode stays independent:** `/sp:dev-review` (`sp:code-verification` review mode) and the `task-pipeline.yaml` reviewer path never launch `verify-pipeline.yaml`.
- **Batch scope (`--all`, task 1390):** `--all` dispatches the former `dev-verify --all` operation —
  `Skill(skill="sp:spur-dev", args="verifyall $ARGUMENTS")` (drop `--all` from the args), whose inner per-task leg is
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
The normal `testing → done` transition runs before applicable feature shippability checks; then advance the feature on strict PASS when applicable and
hand off to `sp:next-router`. A final PARTIAL/FAIL or a genuine blocker halts progression after the
selected fix policy has been applied. `--force` re-verifies terminal tasks without reopening them;
`--auto` skips objective HITL prompts, subject to the existing permission boundaries.
