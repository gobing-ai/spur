---
schema_version: 1
name: Fold workflow progress, profile and cost into trace and summary flags with hidden aliases
status: todo
template: feature-impl
created_at: 2026-12-14T07:50:06.009Z
updated_at: "2026-12-14T16:53:28.878Z"
feature_id: A372
priority: P2
tags:
  - cli
  - workflow

dependencies: ["1592"]
estimate_hours: 4
---

## 1593. Fold workflow progress, profile and cost into trace and summary flags with hidden aliases

### Background

Covers A372 R1 and R11. Plan C7 keeps one visible verb per read model. `workflow progress` (`apps/cli/src/commands/workflow/progress.ts:80`) projects one run through `projectWorkflowProgress` (`:2`, `:95`). `workflow trace [run-id]` (`trace.ts:448`) already owns the per-run view, so progress becomes a trace view.

**Refine corrections (2026-12-14)**

- **Fold `workflow profile` and `cost` into `summary --by run|node|cost` (R2): dropped as invalid.**
  - The three verbs read disjoint inputs with disjoint flags:
    - `summary` (`summary.ts:26-34`) measures runs from `--progress <file>` JSON plus a host transcript, or `--rollup`.
    - `profile <workflow>` (`profile.ts:26-29`) samples the last N done runs through `workflow trace`.
    - `cost` (`cost.ts:47-52`) reads `.spur/spur.db` per workflow and runs the `--budget` gate.
  - A `--by` switch would hide three option sets behind one verb: more combinations for agents to misuse, which defeats C7's goal.
  - R2, its AC, plan step and design note are removed; the other R numbers are kept.
  - Feature A372 scenario R2 needs an operator decision (see the refineall report), and task 1592 records the consent row as withdrawn.
- Claim: "summary consumes overlapping run-history views". Reality: `summary` consumes `workflow progress --json` files (`summary.ts:20-21`), so its help text names the old spelling. Resolution: R11 includes `summary.ts` help text.
- Title still names "profile and cost"; the CLI cannot rename tasks. Estimate set at 4h, down from the 6h implied before the drop.

### Requirements

- [ ] R1.
  - `spur workflow trace <run-id> --view progress [--json|--json-envelope]` prints exactly what `workflow progress <run-id>` printed: the same JSON bytes and the same human output.
  - `--view` accepts only `progress`. Two misuses exit 2 with a usage message: `--view` without `<run-id>`, and `--view` combined with `--follow` or `--output`.
  - `workflow progress <run-id>` stays registered with `{ hidden: true }` and prints byte-identical output.
- [ ] R11. Live callers and docs name `workflow trace <run-id> --view progress`:
  - `summary.ts` help text
  - `plugins/sp/skills/spur-cli/references/workflows.md`
  - `plugins/sp/skills/spur-dev/references/{dev-operations,execution-batch-report}.md`
  - `docs/design/{cli-contracts,workflow-observability,observability-contracts,run-record-contract,workflow-execution-economy,session-review}.md`
  - `apps/cli/tests/json-envelope-inventory.test.ts` keeps both spellings.
- Out of scope:
  - `workflow profile`, `cost` and `summary` (kept as they are).
  - Removing the alias (A371).
  - Dated history rows in `harness-surface-governance.md`.

### Acceptance Criteria

- [ ] AC1 — workflow progress survives as a trace view with a byte-identical hidden alias (req: R1)
- [ ] AC2 — Callers and docs follow each surface change in the same task (req: R11)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T16:53:14.866Z

- **Fold profile and cost into summary?** No. They read disjoint inputs, so the fold was dropped at refine. Keep all three verbs.
- **What `--view` without a run-id does:** it exits 2 with a usage error. It does not list runs.

### Design

**Precondition:** task 1592 records a grant for row (a). If row (a) is refused, cancel this task.

**Frozen names:**
- Option `--view <name>` on `workflow trace`, with the single choice `progress`, enforced through commander `.choices(['progress'])`.
- Exported function `runWorkflowProgress(context, runId, opts: { json?: boolean; jsonEnvelope?: boolean })` in `apps/cli/src/commands/workflow/progress.ts`, extracted unchanged from the current `.action` body.
- No new `spur-app` API and no MCP tool.

**Where:**
- `progress.ts`: extract the function and register the verb with `{ hidden: true }`.
- `trace.ts`, inside the `.action` at line 448: when `options.view === 'progress'`, validate that run-id is present and that neither `--follow` nor `--output` is set. Then return `runWorkflowProgress(...)`.

**Why byte-identical holds:** both spellings call one function. No copied render path exists.

**Anti-patterns:**
- No second projection or renderer.
- No hardcoded hidden list: hidden-ness is the commander flag, which the A37 `commandSurface` snapshot reads (`apps/cli/src/command-surface.ts:26`).
- Do not change `projectWorkflowProgress`.
- Do not touch profile, cost or summary behaviour.

**Handoff:** task 1596 documents the final surface. Leave `workflows.md` naming `trace --view progress`.

### Plan

0. Confirm that 1592 granted row (a).
1. Write the failing tests first, in `apps/cli/tests/commands/workflow/trace.test.ts` against a seeded run:
   - `trace <id> --view progress --json` equals `progress <id> --json` byte for byte, and the same holds for human output.
   - `--view` without a run-id exits 2.
   - `--view` with `--follow` exits 2.
   - In `progress.test.ts`, `commandSurface` marks `workflow progress` hidden.
2. Extract `runWorkflowProgress`, add `--view`, and set `hidden: true` (R1).
3. Sweep the R11 files and update the `summary.ts` help text.
4. Run `(cd apps/cli && bun test tests/commands/workflow)`, `bun test plugins/sp/tests/cli-surface-parity.test.ts` and `bun run reference-inventory-check`, then `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
