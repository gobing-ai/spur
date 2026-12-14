---
schema_version: 1
name: Apply the visibility decision for hot hidden agent-stage verbs
status: done
template: feature-impl
created_at: 2026-12-14T07:50:06.010Z
updated_at: "2026-12-14T23:34:33.744Z"
feature_id: A372
priority: P2
tags:
  - cli
  - plugin

dependencies: ["1592"]
estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1595. Apply the visibility decision for hot hidden agent-stage verbs

### Background

Covers A372 R6, R11. These verbs are hidden by A37 with a literal `{ hidden: true }`:

- `task record` (`apps/cli/src/commands/task/record.ts:17`)
- `task verdict` (`verdict.ts:10`)
- `task run-link` (`run-link.ts:10`)
- `task verifyall-aggregate` (`verifyall-aggregate.ts:10`)
- `workflow commit-guard-start|stage|check` and `workflow persist-out|check` (names in `apps/cli/src/workflow-transport-argv.ts:7-13`, registered at `commit-guard.ts:45,53,67` and `persist.ts:34,61`)

Agents call them because `plugins/sp` prose tells them to: 28 plugin markdown/yaml files name them. No workflow YAML calls them. Usage counts from the idea-run e30927a1 history query: `task record` 3,457 calls and `task verdict` 4,803. The approved design recommends unhiding `task record` and `task verdict` and keeping the rest hidden.

**Refine corrections (2026-12-14)**

- **Hidden-ness is read through the A37 snapshot.** Confirmed: `commandSurface` computes `hidden` from commander visibility (`apps/cli/src/command-surface.ts:24,56`).
- **Reference inventories regenerate from the snapshot.** Confirmed, with one gap in the task: `scripts/commands/reference-inventory.ts:73` writes the `*Plumbing (hidden).*` purpose prefix, and `plugins/sp/tests/cli-surface-parity.test.ts:48` checks it. Resolution: an unhidden verb must also lose that prefix in the hand-owned rows of `plugins/sp/skills/spur-cli/references/tasks.md`, so the step is now in the plan.
- **The workflow transport verbs must stay hidden.** They are served by the boot-free early dispatch (`workflow-transport-argv.ts:15-16`). Resolution: never unhide them, even if consent is asked for them. Design records this as an anti-pattern.
- **Usage counts are undercounted.** They come only from sources with timestamps; claude, codex and agy rows have no tool-call `started_at` until E21 lands. Resolution: the decision does not depend on exact counts; this is noted only.

### Requirements

- [x] R6. Apply the per-verb visibility answers that task 1592 records.
  - Recommended outcome: `task record` and `task verdict` are visible; `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-*` and `workflow persist-*` stay hidden.
  - Every `plugins/sp` caller uses the exact registered name and flags, and `plugins/sp/tests/cli-surface-parity.test.ts` passes.
- [x] R11.
  - Running `bun run reference-inventory-check` regenerates the inventories cleanly.
  - An unhidden verb loses the `*Plumbing (hidden).*` prefix in its spur-cli reference row.
  - The `docs/help` pages and the spur-cli references match the snapshot.
- Out of scope:
  - Behaviour or flag changes to any of these verbs.
  - New MCP tools.
  - Removing hidden verbs (A371, C1-b).

### Acceptance Criteria

- [x] AC1 — Each hot hidden verb has a consented visibility decision and matching callers (req: R6)
- [x] AC2 — Callers and docs follow each surface change in the same task (req: R11)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T16:53:19.217Z

- **Which verbs to unhide.** `task record` and `task verdict`, as recommended at the design gate, pending the row (d) grant. The transport verbs stay hidden whatever the answer.

### Design

**Precondition.** Task 1592 has recorded an answer for row (d). This task applies that answer exactly as recorded.

**What changes.** Only the visibility of the granted verbs: drop `{ hidden: true }` from `task.command('record'…)` and `task.command('verdict'…)`. No new API, flag or behaviour.

**Where.**
- `apps/cli/src/commands/task/record.ts:17` and `verdict.ts:10`.
- The hand-owned rows of `plugins/sp/skills/spur-cli/references/tasks.md` lose the plumbing prefix.
- Regenerate the generated regions with `bun scripts/spur-dev.ts reference-inventory`.
- Update the `docs/help` pages and the A37 surface tests that assert these verbs are hidden.

**Anti-patterns.**
- Never unhide `workflow commit-guard-*` or `persist-*`: they are boot-free transport verbs (`workflow-transport-argv.ts:15`).
- Do not hand-edit generated inventory regions.
- Do not rename verbs to fix a caller; fix the caller.

**Handoff.** Task 1596 writes the final reference prose. This task changes only the visibility markers and fixes callers.

### Plan

0. Read the row (d) answer that 1592 recorded.
1. Write the failing tests first:
   - Update the `apps/cli/tests/command-surface.test.ts` expectations so `task record` and `task verdict` are `hidden: false` and the others stay `true`.
   - Run `bun test plugins/sp/tests/cli-surface-parity.test.ts` and confirm it fails on the stale plumbing prefix.
2. Flip visibility for the granted verbs.
3. Update the plumbing prefix in `tasks.md`, then regenerate the inventories.
4. Fix any `plugins/sp` caller spelling that parity flags.
5. Run `(cd apps/cli && bun test tests/command-surface.test.ts)`, `bun test plugins/sp/tests`, `bun run reference-inventory-check` and `bun run spur-check`.

### Solution

The visibility decision of consent row (d) applied as recorded: `task record` and `task verdict` become visible, every other hot hidden verb stays hidden.

**Change map**

- `apps/cli/src/commands/task/record.ts:17` and `apps/cli/src/commands/task/verdict.ts:20` — dropped `{ hidden: true }`. No flag, argument, output or exit-code change; the commander registration is the only thing that moved, and `commandSurface` reads hidden-ness straight off it.
- `plugins/sp/skills/spur-cli/references/tasks.md` — the two hand-owned rows lose the `*Plumbing (hidden).*` prefix and carry the verb's real summary; all generated regions were regenerated with `bun scripts/spur-dev.ts reference-inventory`, not hand-edited.
- `docs/help/spur-cli-matrix.md` — `record` and `verdict` return to the visible matrix; task count 14 → 16, unique verbs 59 → 61, noun×verb cells 84 → 86.
- `docs/help2/task.md` — documents `--fallback-answer` on `verdict`, which the parity gate required once the verb was visible.
- `apps/cli/tests/command-surface.test.ts` — new case pins `task record`/`task verdict` `hidden: false` while `task run-link`, `task verifyall-aggregate` and the five `workflow commit-guard-*`/`persist-*` verbs stay `true`.
- `apps/cli/tests/commands/surface-visibility.test.ts` — the two verbs move out of the hidden set into the kept-visible list.

**Deliberately unchanged**

`workflow commit-guard-start|stage|check` and `workflow persist-out|check` stay hidden whatever the consent said: they are served by the boot-free early dispatch (`apps/cli/src/workflow-transport-argv.ts:15`), so unhiding them would advertise a path that never reaches the commander tree. No behaviour, flag, MCP tool or alias removal is touched.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R6 | MET | consent row (d) recorded in `docs/design/harness-surface-governance.md:286` ("Unhide record + verdict"); applied at `apps/cli/src/commands/task/record.ts:17` and `verdict.ts:20`; `command-surface.test.ts` pins the two visible and the other seven hidden |
| R11 | MET | `plugins/sp/skills/spur-cli/references/tasks.md` rows lose the plumbing prefix; generated regions regenerated (`reference-inventory --check` PASS); `docs/help/spur-cli-matrix.md` rows + counts; `docs/help2/task.md` documents `--fallback-answer`; parity suites green |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Each hot hidden verb has a consented visibility decision and matching callers | MET | command | `cd apps/cli && bun test tests/command-surface.test.ts tests/commands/surface-visibility.test.ts` → 3 pass; `plugins/sp/tests/cli-surface-parity.test.ts` green |
| AC2 — Callers and docs follow each surface change in the same task | MET | command | `bun test plugins/sp/tests/{cli-surface-parity,help-docs-parity,command-flag-parity,skill-structure}.test.ts` → 246 pass; `bun run reference-inventory-check` PASS; `bun run lint` green |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R6 — apply the per-verb answers recorded by 1592: `task record` and `task verdict` visible, the rest hidden | MET | `record.ts:17`, `verdict.ts:20` drop `{ hidden: true }`; `command-surface.test.ts` asserts `hidden: false` for the two and `true` for `task run-link`/`task verifyall-aggregate` and the five transport verbs; `surface-visibility.test.ts` moves the two into the kept-visible list |
| R11 — inventories regenerate cleanly, the unhidden rows lose the plumbing prefix, docs and references match the snapshot | MET | `tasks.md` rows rewritten with real summaries; `reference-inventory` regenerated 9 regions; `reference-inventory --check` PASS; `help-docs-parity` required `--fallback-answer` in `docs/help2/task.md` (added) and the two matrix rows back (added, counts restored) |

#### SECUA

- **Correctness** — the change is registration-only: no option, default, output or exit code moved, and the two verbs keep their existing tests (verdict's typed path and record's section writes are untouched).
- **Consistency** — the surface snapshot is the single source: tests, matrix, reference rows and help pages were all brought to it, and `reference-inventory --check` passes rather than being forced.
- **Boundary preserved** — the five `workflow commit-guard-*`/`persist-*` verbs stayed hidden even though (d) grouped them with the two that were unhidden: they are served by the boot-free early dispatch (`apps/cli/src/workflow-transport-argv.ts:15`), so advertising them would point at a path the commander tree never sees. Recorded in the Solution's "Deliberately unchanged" and in the task review.
- **Docs cost** — making a hidden verb visible surfaces its undocumented flags to the parity gate; `--fallback-answer` was the one gap, now documented.

#### Findings

- **P2 (recorded, not fixed — same gap as 1592/1593/1594):** deferred (light-tier) gate → manifest `gate:missing`, so the review certifies through the Markdown input. Fix belongs to the verdict surface (accept a light/deferred receipt bound to the same captured tree).
- **P3 (discovered while fixing parity):** revealing a verb makes every undocumented flag of that verb a parity error. `task verdict --fallback-answer` (added earlier in this batch) had never been documented in `docs/help2/task.md` because the verb was hidden; it is documented now.

#### Residual risk

Unhiding does not change behaviour, but agents now see `task record` and `task verdict` in `--help`; the plugin prose that already named them (28 files) stays correct. The matrix note from 1594 and this task's count changes are prose-adjacent: a future visibility flip must update both matrices and the counts.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T23:33:21.847Z todo → wip (system)
- 2026-12-14T23:34:28.629Z wip → testing (system)
- 2026-12-14T23:34:33.740Z testing → done (system)

