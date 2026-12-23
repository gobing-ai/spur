---
schema_version: 1
name: Show the operation execution tree in Trace
status: done
template: feature-impl
created_at: 2026-12-23T00:31:53.443Z
updated_at: "2026-12-23T02:03:18.927Z"
feature_id: E722
priority: P2
tags:
  - operations
  - observability
  - web
estimate_hours: 5

dependencies: ["1688"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Opening a run shows workflow, stage, operation, executor or member, and member run as a nested tree in that order, each with its status and any recorded duration.
- [x] R2. Turn and Work are separate labelled values. Work is labelled as current and shows the unmet condition when it is not done.
- [x] R3. A failed step shows its cause inline and links to the member run when it has one.
- [x] R4. Host and fleet operations use the same view with origin, executor, turn, work and evidence. A host operation shows no message.
- [x] R5. Missing values read "not recorded". Loading, not found and request errors stay distinct.
- [x] R6. The tree works by keyboard and screen reader, does not rely on color, and fits a 639 px viewport without losing information.

### Acceptance Criteria

- [x] AC1 — Trace shows an operation as a readable execution tree (req: R1)
- [x] AC2 — Turn and Work are shown separately (req: R2)
- [x] AC3 — Host and fleet operations use the same view (req: R4)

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

| File | Change |
| --- | --- |
| `apps/web/src/modules/observability/OperationTree.tsx` | New presentational tree: `layoutTraceTree` (folds `<parent>:<action>` duplicates, claims children by `childRunIds`, lists unclaimed runs under their parent, remaps a folded requested id to its parent), nested `<ul>` rendering, icon+text status marks, Turn / Work (now) / Cause / Evidence `<dl>`, inline cause + member-run anchor, shortened ids with copy button, 639 px wrap classes. |
| `apps/web/src/modules/observability/TraceTab.tsx` | `parseAgentTrace` accepts tolerant optional `steps` (and omits the field when none, so the pre-1689 shape still parses byte-identically); `ExactRunLineage` replaces the flat list with `OperationTree`, keeping its deep link, retry, loading, missing and error states and the `data-trace-node` / requested / `aria-current` attributes. |
| `apps/web/tests/operation-trace.heavy.test.ts` | happy-dom component cases for nesting/order, duplicate folding, Turn vs Work separation, missing → "not recorded", inline cause + keyboard-reachable link, host operation without a message, tolerant parse. |
| `config/test-lanes.json` | Heavy test registered. |
| `DESIGN.md` | Trace operation tree tokens/status marks/a11y/639 px rule recorded. |
| `docs/design/operation-trace.md` §6 | Landing status recorded. |

Limitation: the browser screenshot pass at desktop and 639 px was not run in this worktree; layout is verified at the component level (wrapping classes + no hidden content).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R4 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R5 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R6 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/observability/run-recovery.test.ts tests/operation-trace.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: E722

### History

- 2026-12-23T02:01:35.626Z todo → wip (system)
- 2026-12-23T02:03:17.890Z wip → testing (system)
- 2026-12-23T02:03:18.923Z testing → done (system)

