---
schema_version: 1
name: Apply the visibility decision for hot hidden agent-stage verbs
status: todo
template: feature-impl
created_at: 2026-12-14T07:50:06.010Z
updated_at: "2026-12-14T16:53:30.804Z"
feature_id: A372
priority: P2
tags:
  - cli
  - plugin

dependencies: ["1592"]
estimate_hours: 2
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

- [ ] R6. Apply the per-verb visibility answers that task 1592 records.
  - Recommended outcome: `task record` and `task verdict` are visible; `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-*` and `workflow persist-*` stay hidden.
  - Every `plugins/sp` caller uses the exact registered name and flags, and `plugins/sp/tests/cli-surface-parity.test.ts` passes.
- [ ] R11.
  - Running `bun run reference-inventory-check` regenerates the inventories cleanly.
  - An unhidden verb loses the `*Plumbing (hidden).*` prefix in its spur-cli reference row.
  - The `docs/help` pages and the spur-cli references match the snapshot.
- Out of scope:
  - Behaviour or flag changes to any of these verbs.
  - New MCP tools.
  - Removing hidden verbs (A371, C1-b).

### Acceptance Criteria

- [ ] AC1 — Each hot hidden verb has a consented visibility decision and matching callers (req: R6)
- [ ] AC2 — Callers and docs follow each surface change in the same task (req: R11)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
