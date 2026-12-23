---
schema_version: 1
name: Add the Operations list and link messages with traces
status: todo
template: feature-impl
created_at: 2026-12-23T00:31:53.443Z
updated_at: "2026-12-23T00:48:09.381Z"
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

Depends on tasks 1688 and 1689, which wait for G85 tasks 1685 and 1686.

**Refine corrections (2026-12-22)**

- Claim: this task depends directly on 1685 and 1686. Reality: its recorded dependencies are 1688 and 1689. Resolution: Background corrected.
- Claim: a URL parameter alone can open a message. Reality: details live in `PinnableTooltip`, which keeps its open state private. Resolution: Design adds one `defaultPinned` prop.
- Claim: an unknown message can be detected today. Reality: `loadReceipt` (`A2aSequence.tsx:819`) turns an empty answer and a failed request into the same error. Resolution: Design adds a `missing` state.
- Claim: the read model can name the operation on a message. Reality: the sequence never calls it; it reads receipts from the `requests` procedure, which has no operation field. Resolution: the receipt gains an optional `op`.
- Claim: the list error can be isolated while sharing the totals request. Reality: one response carries both, so one failure hides both. Resolution: the tab makes a second request for the list.
- Claim: the empty state only affects totals. Reality: `A2aTab` hides everything below it when no requests were recorded, but local fleet work makes no A2A request. Resolution: the list renders outside that condition.
- Claim: changing filters keeps every `a2a.` parameter. Reality: `withA2aFilters` deletes all of them first. Resolution: Design defines when `a2a.messageId` stays.

### Requirements

- [ ] R1. The Observability A2A tab lists operations in the selected time range with operation, target, executor, turn, work, duration and parent run.
- [ ] R2. Selecting an operation opens its run in Trace.
- [ ] R3. The list has separate loading, empty and error states, and says when it is truncated. Its failure does not hide the transport totals, and it shows when there are no transport requests.
- [ ] R4. An operation's message link opens the A2A sequence with that message focused and its details open. The message names the operation and links back to it.
- [ ] R5. An unknown message ID shows "message not found". A failed lookup shows an error instead. Existing sequence filters and other URL parameters keep working.
- [ ] R6. One repeatable browser proof covers all eight E722 scenarios and writes `.spur/run/operation-trace.json` with screenshots.

### Acceptance Criteria

- [ ] AC1 — The Operations list opens the matching trace (req: R1)
- [ ] AC2 — Messages and traces link to each other (req: R4)

### Q&A

- **One request or two?** Two. The list reads the corpus and can be slow or fail, and the totals must not wait for it.
- **Does this add a public surface?** It adds optional response fields and one Board URL parameter. No route, CLI verb or MCP tool is added.
- **Which run does a row open?** The operation's own run, or the parent run for `stage.run`, so the stage is shown in context.

### Design

Contract: `docs/design/operation-trace.md` §6 and §7.

**Files:** `apps/web/src/modules/observability/A2aTab.tsx`, new `OperationsList.tsx` beside it and `OperationTree.tsx`; `apps/web/src/modules/integrations/{helpers.ts,A2aSequence.tsx,IntegrationsModule.tsx}`; `apps/web/src/components/ui/PinnableTooltip.tsx`; `packages/contracts/src/inbox.ts`; `apps/server/src/modules/inbox/handlers.ts`.

- **List request:** `OperationsList` fetches `operations=1` itself with the tab's range, and ignores the totals in that response. The Summary tab and the totals request do not send it.
- **List view:** a `table-xs` like the tab's detail table, placed outside the `totalRequests === 0` branch. At 639 px and below, stack the rows with `useMediaQuery`, as `SystemEventsTab.tsx:1141` does.
- **Open a row:** `onNavigate({ tab: 'trace', runId })`. For `stage.run` the run is the parent run. A row without a run has no link.
- **Message link:** new `messageLink({ id, threadId, createdAt })` beside `traceLink`. It builds `/board/integrations?tab=a2a` with `a2a.threadId`, `a2a.since` set to the message's own time, and `a2a.messageId`. `since` is inclusive, so the message is on the first page. `OperationTree` uses it.
- **Focus parameter:** `decodeA2aFilters` and `encodeA2aFilters` carry `messageId`; `a2aTimelineInput` does not send it. Changing any filter removes it, because the message may no longer be listed.
- **Opening details:** `PinnableTooltip` gains `defaultPinned?: boolean`: on mount, scroll the trigger into view, focus it and pin. Existing callers do not change.
- **Lookup:** when `a2a.messageId` is set, call `loadReceipt`. Its state gains `missing` for an empty answer. Show "message not found" only for `missing`.
- **Tab:** `IntegrationsModule` initializes `activeId` from `?tab=` when it is a known tab ID, else Summary.
- **Operation on a message:** `inboxRequestSchema` gains optional `op: { name, target }`, filled from the row's `op` without its payload. `ArrowDetail` shows it as the label of the existing `traceLink`.
- The proof seeds data only in a temporary project and database.
- Assumes from 1688: `operationListSchema` and `message`. Assumes from 1689: `OperationTree`. Leaves: nothing; this closes E722.

### Plan

1. Add failing browser cases to `apps/web/tests/operation-trace.heavy.test.ts`: wrong or missing columns; a row opening the wrong run; a list error hiding the totals; a message outside the default window not found; the link landing on another tab; an unknown ID showing an empty view or a failed lookup shown as not found; the list missing when there are no transport requests; the operation payload in a receipt; filters lost.
2. Add the Operations list with its own request.
3. Add `defaultPinned`, the message parameter and lookup state, the tab deep link, the receipt field and both links. Existing sequence and tooltip tests must pass unchanged.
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
