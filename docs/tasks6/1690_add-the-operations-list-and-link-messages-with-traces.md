---
schema_version: 1
name: Add the Operations list and link messages with traces
status: todo
template: feature-impl
created_at: 2026-12-23T00:31:53.443Z
updated_at: "2026-12-23T00:32:35.775Z"
feature_id: E722
priority: P2
tags:
  - operations
  - observability
  - a2a
  - web
estimate_hours: 6

dependencies: ["1688", "1689"]
---

## 1690. Add the Operations list and link messages with traces

### Background

The Observability A2A tab shows transport totals only, so there is no way to find an operation without its run ID. A message already links to Trace (`traceLink`, `apps/web/src/modules/integrations/helpers.ts:576`), but Trace cannot open a message.

Depends on G85 tasks 1685 and 1686: both pilots must pass before this starts.

### Requirements

- [ ] R1. The Observability A2A tab lists operations in the selected time range with operation, target, executor, turn, work, duration and parent run.
- [ ] R2. Selecting an operation opens its run in Trace.
- [ ] R3. The list has separate loading, empty and error states, and says when it is truncated. Its failure does not hide the transport totals.
- [ ] R4. An operation's message link opens the A2A sequence with that message focused and its details open. The message names the operation and links back to it.
- [ ] R5. An unknown message ID shows "message not found". Existing sequence filters and other URL parameters keep working.
- [ ] R6. One repeatable browser proof covers all eight E722 scenarios and writes `.spur/run/operation-trace.json` with screenshots.

### Acceptance Criteria

- [ ] AC1 — The Operations list opens the matching trace (req: R1)
- [ ] AC2 — Messages and traces link to each other (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Contract: `docs/design/operation-trace.md` §6 and §7.

- Request `operations=1` from this tab only; the Summary tab must not pay for it.
- Use the existing table and state components in `A2aTab.tsx`, and the existing `{ tab: 'trace', runId }` intent (`tabs.ts`).
- The message link uses the existing `a2a.threadId` and `a2a.since` filters plus a new `a2a.messageId` in `decodeA2aFilters` (`helpers.ts:880`). `a2a.messageId` focuses a message; it is not sent as a query filter.
- `IntegrationsModule.tsx:35` keeps the active tab in local state. Read the tab from the URL on load so the link can open the A2A tab.
- The operation name on a message comes from the read model, not from parsing the body.
- The proof seeds data only in a temporary project and database.

### Plan

1. Add failing browser cases to `apps/web/tests/operation-trace.heavy.test.ts`: wrong or missing columns; a row opening the wrong run; a list error hiding the totals; a message outside the default window not found; the link landing on another tab; an unknown ID showing an empty view; filters lost.
2. Add the Operations list.
3. Add the message parameter, the tab deep link and both links.
4. Complete the proof for R1–R8, compare table row counts before and after, and write the JSON and screenshots.
5. Run `bun run test:heavy`, `bun run spur-check` and `bun run build`. Mark `docs/design/operation-trace.md` implemented and update `docs/design/integrations-module.md`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: E722

### History
