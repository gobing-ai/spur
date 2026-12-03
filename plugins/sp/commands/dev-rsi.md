---
description: "Run and triage Spur's bounded Recursive Self-Improvement (RSI) workflow: inspect queued proposals, SIM memory, and open Canary Watches; run one rsi-loop cycle; and triage receipts, retained Tier-2 lanes/tasks, excludedTier3 proposals, and failures. With --fix auto: apply safe pure-doc / 1-2-line fixes inline and file remaining findings as an implement-ready review task. With --fix all: fix every actionable non-Tier-3 finding inline and file no task. Triggers: run rsi, dev rsi, trigger rsi loop, triage rsi cycle, rsi status"
requires: [cli:spur, local-fs]
role: planner
argument-hint: "[list|run|triage] [--dry-run] [--auto] [--fix <none|auto|all>]"
allowed-tools: ["Bash", "Read", "Edit", "Write", "Grep", "Glob"]
---

# Dev RSI

Operator surface for Spur's bounded Recursive Self-Improvement loop (`rsi-loop.yaml`,
features `I621`–`I624`). Composes the existing deterministic `spur workflow … --json` CLI verbs
with structured post-cycle triage and optional bounded remediation — adding zero new CLI nouns or
verbs.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `[list\|run\|triage]` | Operation mode. `list`: read-only inventory (queued proposals, SIM memory/cooldowns, open Canary Watches, recent cycles, retained Tier-2 lanes). `run`: preflight → execute one `rsi-loop` cycle → triage its receipts. `triage`: inspect and triage the latest cycle record and receipts without starting a new cycle. | `run` |
| `--dry-run` | Validate and dry-run `rsi-loop` (`spur workflow run rsi-loop --dry-run --json`) without running trials or mutating lanes/DB. Valid with `run`. | off |
| `--auto` | Skip objective HITL confirmation gates between preflight, cycle execution, and triage/task filing. Never bypasses safety boundaries (Tier-3 protection, outward PR opt-in). | off |
| `--fix` `<none\|auto\|all>` | Post-triage remediation for operational/harness findings surfaced by the cycle. `none`: report and recommend only. `auto`: apply safe pure-doc / 1–2-line fixes inline, then file remaining findings as a consolidated implement-ready review task (`spur task create --template review`). `all`: fix every actionable non-Tier-3 finding inline and file no follow-up task. | `none` |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

```
/sp:dev-rsi                                   # preflight → live rsi-loop cycle → report-only triage
/sp:dev-rsi list                              # read-only queue, SIM memory, Canary Watch, and lane inventory
/sp:dev-rsi run --dry-run                     # validate + dry-run rsi-loop without spending model budget
/sp:dev-rsi triage --fix auto                 # triage latest cycle; fix simple issues inline, file rest as task
/sp:dev-rsi --auto --fix auto                 # hands-off cycle + triage + bounded remediation
/sp:dev-rsi --auto --fix all                  # hands-off cycle + fix all actionable non-Tier-3 findings inline
```

## Implementation

Runs inline in the host session; `spur workflow` verbs and flags follow the [workflow reference](../skills/spur-cli/references/workflows.md). Always parse `spur` CLI output with `--json` and never direct-write task/feature corpus files.

**1. Preflight & Inventory (`list`, and start of `run`)**

Gather current RSI and executor readiness state using deterministic CLI reads:

```bash
spur agent doctor --json
spur workflow validate rsi-loop.yaml --json
spur workflow proposals --status queued --json
spur workflow memory --json
```

Readiness checks before any live cycle:
- `rsi-loop.yaml` is opt-in and ships in the `workflows-optional` directory (outside the default shared `workflows/` layer). Register that `workflows-optional` directory under `workflows.paths` in `~/.config/spur/config.yaml` (or `.spur/config.yaml`) before running `spur workflow validate rsi-loop.yaml --json` or `spur workflow run rsi-loop.yaml --json` by bare name.
- Confirm `spur agent doctor --json` reports a usable elected `coder` executor. If the elected
  coder lacks attested `executionCapabilities` (`fsWrite: available`, `processSpawn: available` in
  `~/.config/spur/config.yaml`), stop before starting a live cycle and report the exact remediation
  snippet — `workflow eval` will fail closed on capability attestation (0706 R5).
- For first-time or post-upgrade verification, graduate in order: `list` → `run --dry-run` →
  `run --fix none` (one live cycle proving at least one end-to-end Tier-1/Tier-2 outcome) before
  enabling `--auto --fix auto` or `--auto --fix all`.

Inspect local evolution state when present (read-only):
- Open Canary Watches: `.spur/evolution/snapshots/*/watch.json`
- Latest cycle record: newest `.spur/evolution/cycles/*.json`
- Retained Tier-2 worktree lanes: `git worktree list` and `git branch --list "sp/run-rsi-*"`

Summarize counts: queued proposals (noting Tier 1–2 eligible vs Tier-3 excluded), active SIM
cooldowns/negative trials, open watches, and retained lanes. If mode is `list`, stop here and
print the summary table.

**2. Cycle Execution (`run`)**

- If `--dry-run`: run `spur workflow run rsi-loop.yaml --dry-run --json` and report
  status/transitions; skip Step 3 remediation.
- Otherwise (confirm with operator unless `--auto` is set): run
  `spur workflow run rsi-loop.yaml --json`.
  - Capture `runId`, `status`, `.spur/run/<runId>-rsi-lease.status`, and
    `.spur/run/<runId>-rsi-loop.status`.
  - If the lease returned `already-running`, report the single-flight skip and stop cleanly.

**3. Post-Cycle Triage (`run` and `triage`)**

Read `.spur/evolution/cycles/<runId>.json` (or the newest cycle record in `triage` mode) and every
trial receipt referenced under `.spur/evolution/receipts/`.

Report a compact triage table covering:
1. **Cycle outcome:** `stopReason`, `elapsedMs`, `spentUsd` / `measuredCost` (`basis`, `evalUsd`, `mutateUsd`), `remaining` count.
2. **Trials:** per-trial `proposalId`, `outcome` (`promoted` / `pr-opened` / `rejected` / `error`), `rootCause`, `laneBranch`, and any created Tier-2 review task WBS.
3. **Excluded Tier-3 proposals:** list `excludedTier3` IDs/paths so silent drops are visible.
4. **Actionable findings:** group failures or harness/environment defects by severity (`P1`–`P3`) with `file:line` evidence.

**4. Bounded Remediation (`--fix <none|auto|all>`)**

- **`--fix none` (default):** Report findings and recommended next commands (`/sp:dev-review`,
  `/sp:dev-refine <wbs>`, or `git worktree remove`) without editing files or creating tasks.
- **`--fix auto`:**
  1. Apply only safe, simple fixes directly (pure documentation or 1–2-line non-policy fixes) and
     verify with targeted checks (`biome`, `tsc --noEmit`, focused `bun test`).
  2. File all remaining cross-cutting, policy, or multi-file findings as a single consolidated
     review task via `spur task create "<title>" --template review --json` and populate
     `Background` (`#### Review Findings`), `Requirements`, and `Design` via `spur task update`
     (verify with `spur task check <wbs> --json`).
- **`--fix all`:** Fix every actionable finding inline with targeted verification and file no task.

**Safety Boundaries (Non-Negotiable)**

- Never auto-widen `AUTONOMY_TIER_RULES` (`packages/app/src/evolution/autonomy-policy.ts`) or edit
  Tier-3 protected files (the boundary rule pack, `packages/config/**`, `.github/workflows/**`,
  `docs/99_PROJECT_CONSTITUTION.md`, `.env*`) under `--fix auto` or `--fix all` — always surface
  those as operator decisions.
- Never auto-merge or push retained Tier-2 lanes; outward PRs remain gated by `evolution.rsi.tier2Pr`.
- Never raw-write task/feature files under `docs/tasks*` or `docs/features/`; use `spur task` /
  `spur feature` exclusively.
