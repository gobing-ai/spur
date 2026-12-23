---
schema_version: 1
name: Show the operation execution tree in Trace
status: todo
template: feature-impl
created_at: 2026-12-23T00:31:53.443Z
updated_at: "2026-12-23T00:48:07.497Z"
feature_id: E722
priority: P2
tags:
  - operations
  - observability
  - web
estimate_hours: 5

dependencies: ["1688"]
---

## 1689. Show the operation execution tree in Trace

### Background

Trace shows an exact run as a flat list of UUIDs and statuses (`ExactRunLineage`, `apps/web/src/modules/observability/TraceTab.tsx:361`). A reader cannot see the stage, operation, member or result.

Depends on task 1688, which waits for G85 tasks 1685 and 1686.

**Refine corrections (2026-12-22)**

- Claim: this task depends directly on 1685 and 1686. Reality: its recorded dependency is 1688. Resolution: Background corrected.
- Claim: lineage nodes can be nested as they are. Reality: nodes are runs; stages come from the `steps` added in 1688. Resolution: Design defines how they nest.
- Claim: each agent row is one member run. Reality: a member run also has a second row named `<runId>:<action>` for its own agent process, so the tree would show it twice. Resolution: Design folds it into its parent.
- Claim: a failed step links only to its member run. Reality: a host step has no member run. Resolution: R3 links to the member run when there is one.

### Requirements

- [ ] R1. Opening a run shows workflow, stage, operation, executor or member, and member run as a nested tree in that order, each with its status and any recorded duration.
- [ ] R2. Turn and Work are separate labelled values. Work is labelled as current and shows the unmet condition when it is not done.
- [ ] R3. A failed step shows its cause inline and links to the member run when it has one.
- [ ] R4. Host and fleet operations use the same view with origin, executor, turn, work and evidence. A host operation shows no message.
- [ ] R5. Missing values read "not recorded". Loading, not found and request errors stay distinct.
- [ ] R6. The tree works by keyboard and screen reader, does not rely on color, and fits a 639 px viewport without losing information.

### Acceptance Criteria

- [ ] AC1 — Trace shows an operation as a readable execution tree (req: R1)
- [ ] AC2 — Turn and Work are shown separately (req: R2)
- [ ] AC3 — Host and fleet operations use the same view (req: R4)

### Q&A

- **What does an old run without steps show?** Its run row with status, and "not recorded" for the operation.
- **Are Turn and Work shown on every row?** Only on operation rows. Workflow and run rows show their own status.

### Design

Contract: `docs/design/operation-trace.md` §6, and root `DESIGN.md` for tokens and status marks.

**Files:** new `apps/web/src/modules/observability/OperationTree.tsx`; `TraceTab.tsx` (`parseAgentTrace` `:336`, `ExactRunLineage` `:361`); `DESIGN.md`.

- **Nesting:** run → its `steps` → the runs in `childRunIds`. A run that no step claims is listed directly under its parent. A run is rendered once.
- **Folding:** a node whose ID is `<parentRunId>:<action>` is not its own row. If it is the requested run, mark its parent as current.
- **Step row:** stage; operation name and target; executor or member; duration. Then `Turn`, `Work (now)`, cause and evidence as a `<dl>`.
- Replace only the list inside `ExactRunLineage`. Keep its deep link, retry, loading, missing and error states. The row list and `RunDetailBody` do not change.
- Use nested `<ul>` lists, always expanded. No tree widget, tree ARIA role or new dependency.
- Keep `data-trace-node`, `data-trace-node-requested` and `aria-current` on run rows. Add `data-trace-step` on steps.
- `parseAgentTrace` accepts the new fields and tolerates their absence, so an older server still renders the run rows.
- Status is icon plus text, using the existing status marks. IDs are shortened, with the full value in a copy button.
- At 639 px and below, reduce the indent and let values wrap. Hide nothing.
- Links use `traceLink` for runs. The message link is added in 1690; until then show the message ID as text.
- Assumes from 1688: `steps`, `childRunIds` and `OperationView`. Leaves: the list and message links (1690).

### Plan

1. Add failing browser cases to `apps/web/tests/operation-trace.heavy.test.ts`: wrong nesting or order; Turn and Work merged; no cause or link; a host run showing a message; a member run shown twice; a response without the new fields failing to render; a blank instead of "not recorded"; content lost at 639 px; a link unreachable by keyboard.
2. Extend the parser and replace the flat list with the tree. `apps/web/tests/modules/observability/agent-trace.test.ts` must pass unchanged.
3. Add the Turn, Work, cause and evidence rows.
4. Check the page in a browser at desktop and 639 px widths and save screenshots.
5. Run `bun run test:heavy`, then `bun run spur-check`. Update `DESIGN.md` and `docs/design/operation-trace.md`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: E722

### History
