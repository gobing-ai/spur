---
schema_version: 1
name: Show the operation execution tree in Trace
status: todo
template: feature-impl
created_at: 2026-12-23T00:31:53.443Z
updated_at: "2026-12-23T00:32:35.220Z"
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

Depends on G85 tasks 1685 and 1686: both pilots must pass before this starts.

### Requirements

- [ ] R1. Opening a run shows workflow, stage, operation, executor or member, and member run as a nested tree in that order, each with its status and any recorded duration.
- [ ] R2. Turn and Work are separate labelled values. Work is labelled as current and shows the unmet condition when it is not done.
- [ ] R3. A failed step shows its cause inline and links to the member run.
- [ ] R4. Host and fleet operations use the same view with origin, executor, turn, work and evidence. A host operation shows no message.
- [ ] R5. Missing values read "not recorded". Loading, not found and request errors stay distinct.
- [ ] R6. The tree works by keyboard and screen reader, does not rely on color, and fits a 639 px viewport without losing information.

### Acceptance Criteria

- [ ] AC1 — Trace shows an operation as a readable execution tree (req: R1)
- [ ] AC2 — Turn and Work are shown separately (req: R2)
- [ ] AC3 — Host and fleet operations use the same view (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Contract: `docs/design/operation-trace.md` §6, and root `DESIGN.md` for tokens and status marks.

- Replace the list inside `ExactRunLineage`; keep its deep link, retry and error states. The row list and `RunDetailBody` do not change.
- Use nested `<ul>` lists. No tree widget or new dependency.
- Keep the existing `data-trace-node` attributes so current checks and links still work.
- Extend `parseAgentTrace` to accept the new fields and tolerate their absence.
- Show readable names first; keep the full ID available to copy.
- Add the tree to `DESIGN.md`, because it is a shared Observability pattern.

### Plan

1. Add failing browser cases to `apps/web/tests/operation-trace.heavy.test.ts`: wrong nesting or order; Turn and Work merged; no cause or link; a host run showing a message; a blank instead of "not recorded"; content lost at 639 px; a link unreachable by keyboard.
2. Extend the parser and replace the flat list with the tree.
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
