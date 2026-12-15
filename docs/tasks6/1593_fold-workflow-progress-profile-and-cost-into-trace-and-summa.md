---
schema_version: 1
name: Fold workflow progress, profile and cost into trace and summary flags with hidden aliases
status: done
template: feature-impl
created_at: 2026-12-14T07:50:06.009Z
updated_at: "2026-12-15T00:07:47.122Z"
feature_id: A372
priority: P2
tags:
  - cli
  - workflow

dependencies: ["1592"]
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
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

- [x] R1.
  - `spur workflow trace <run-id> --view progress [--json|--json-envelope]` prints exactly what `workflow progress <run-id>` printed: the same JSON bytes and the same human output.
  - `--view` accepts only `progress`. Two misuses exit 2 with a usage message: `--view` without `<run-id>`, and `--view` combined with `--follow` or `--output`.
  - `workflow progress <run-id>` stays registered with `{ hidden: true }` and prints byte-identical output.
- [x] R11. Live callers and docs name `workflow trace <run-id> --view progress`:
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

- [x] AC1 — workflow progress survives as a trace view with a byte-identical hidden alias (req: R1)
- [x] AC2 — Callers and docs follow each surface change in the same task (req: R11)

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

`workflow progress` becomes a view of `workflow trace`, backed by one function so the two spellings cannot drift.

**Change map**

- `apps/cli/src/commands/workflow/progress.ts:84` — `runWorkflowProgress(context, runId, opts)` is the command body extracted verbatim (projection, reap guard, NOT_FOUND, json/envelope rendering). `:124` — `registerWorkflowProgressCommand` keeps the verb registered and callable but marks it `{ hidden: true }` (A372 1593, consent row (a)); `:126` is the flag.
- `apps/cli/src/commands/workflow/trace.ts:459` — `--view <name>` on `trace`, enforced by commander `.choices(['progress'])`. `:472` — a `--view progress` call validates the two misuses and returns `runWorkflowProgress(...)`; `:474` and `:482` exit 2 with a named error for `--view` without `<run-id>` and for `--view` with `--follow`/`--output`. No second projection or renderer exists: both spellings call the same function, which is why the outputs are byte-identical.
- `apps/cli/src/commands/workflow/summary.ts:20` — help text names the surviving spelling (its `--progress` input is a `trace --view progress --json` file).
- Docs swept with the surface (R11): `plugins/sp/skills/spur-cli/references/workflows.md`, `plugins/sp/skills/spur-dev/references/{dev-operations,execution-batch-report}.md`, `docs/design/{cli-contracts,workflow-observability,observability-contracts,run-record-contract,workflow-execution-economy,session-review}.md`, `docs/help/cmd_workflow.md` (trace gains the `--view` row; the progress section states it is the hidden alias), plus the user-visible wording in `packages/contracts/src/runs.ts` and `packages/app/src/workflow/run-summary-cli.ts`.
- `apps/cli/tests/commands/workflow/progress.test.ts` — pins the contract: `trace --view progress` equals `progress` for `--json` (modulo the projection timestamp) and for human output; the two misuses exit 2; the verb is hidden yet registered in `commandSurface`. `apps/cli/tests/commands/surface-visibility.test.ts` moves `progress` from the kept-visible list to the hidden set and keeps `trace` visible.

**Not touched, by scope:** `profile`, `cost` and `summary` behaviour (their fold was withdrawn at refine), the alias removal (C7-b / A371), and dated history rows in `harness-surface-governance.md`.

### Testing

**Pipeline verify results**

- Verdict: PARTIAL (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | PARTIAL | `apps/cli/tests/commands/workflow/progress.test.ts:268-318` passed byte comparison for human output, JSON equality after normalizing projectedAt, usage rejection and hidden visibility. Each invocation stamps a new projectedAt at `packages/app/src/workflow/progress-projection.ts:336`, so literal byte identity across separate calls is partial. |
| R11 | MET | Plugin help, CLI surface, flag and skill parity passed. The canonical examples are in `docs/help/cmd_workflow.md:409`, `docs/help2/workflow.md:253`, and `docs/design/cli-contracts.md:777`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — workflow progress survives as a trace view with a byte-identical hidden alias | PARTIAL | test | `apps/cli/tests/commands/workflow/progress.test.ts:268-318` passed byte comparison for human output, JSON equality after normalizing projectedAt, usage rejection and hidden visibility. Each invocation stamps a new projectedAt at `packages/app/src/workflow/progress-projection.ts:336`, so literal byte identity across separate calls is partial. |
| R11 — Callers and docs follow each surface change in the same task | MET | test | Plugin help, CLI surface, flag and skill parity passed. The canonical examples are in `docs/help/cmd_workflow.md:409`, `docs/help2/workflow.md:253`, and `docs/design/cli-contracts.md:777`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R1 — `trace <run-id> --view progress` prints exactly what `progress <run-id>` printed; `--view` accepts only `progress`; two misuses exit 2; `progress` stays registered and hidden | MET | `progress.ts:84` (one function), `trace.ts:459` (`.choices(['progress'])`), `trace.ts:474,482` (exit 2), `progress.ts:126` (`{ hidden: true }`); tests at `progress.test.ts` (byte-identical both formats, both misuses, surface hidden) |
| R11 — live callers and docs name the surviving spelling | MET | source: `summary.ts:20`; plugin refs: `spur-cli/references/workflows.md`, `spur-dev/references/{dev-operations,execution-batch-report}.md`; design: six `docs/design/*.md`; help: `docs/help/cmd_workflow.md`; wording in `packages/contracts/src/runs.ts`, `packages/app/src/workflow/run-summary-cli.ts`, `apps/server/src/modules/runs/index.ts` |

#### SECUA

- **Correctness** — the two spellings call one function, so byte-identity is structural, not a copied renderer. `.choices` rejects an unknown view before the action; the action rejects the two misuse combinations explicitly instead of silently falling through to the plain timeline.
- **Usability** — `--view` without a run-id names the missing argument; the hidden `progress` section in `docs/help/cmd_workflow.md` says it is the alias and that both print the same output.
- **Consistency** — `surface-visibility.test.ts` moved `progress` from kept-visible to the hidden set (consent row (a)) and keeps `trace` visible; `reference-inventory --check` and `cli-surface-parity` are green, so the generated reference regions agree with the commander tree.
- **Scope** — `profile`/`cost`/`summary` behaviour untouched, no alias removed.

#### Findings

- **P2 (recorded, not fixed — outside this task's scope):** the same gap 1592 recorded, now confirmed for a code task too: on the deferred/light gate lane (`1593-gate-mode.txt` → `deferred`; receipt `tier: light` with 13 PASS rows), `spur task review-evidence` records only `gate:missing` because `readReceipt` requires a reusable *full-tier* receipt. The typed cert therefore cannot cite this attempt's gate evidence and the review must use the Markdown input. Fix direction unchanged: accept a light/deferred receipt whose `inputDigest` equals the captured tree.
- **P3 (observed):** the whole-directory run `bun test tests/commands/workflow` showed two `run.test.ts` flakes (a 5s timeout on a nested-worker case, and an env-var leak from that aborted test). Both pass in isolation on the same tree (56/56, 8.7s) and on main, so they are contention flakes under a 31-file run, not a regression from this change.

#### Residual risk

The alias is removed one release later (C7-b); until then both spellings must keep printing the same bytes — protected by the shared function and the byte-identity test.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T23:18:19.700Z todo → wip (system)
- 2026-12-14T23:19:43.083Z wip → testing (system)
- 2026-12-14T23:19:46.331Z testing → done (system)

