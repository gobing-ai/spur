---
schema_version: 1
id: "F7"
name: "Task Kanban web parity"
status: done
priority: P2
tags: []
created_at: "2026-06-20T05:06:06.393Z"
updated_at: "2026-12-15T06:23:26.003Z"
---

# F7: Task Kanban web parity

## Goal
Close the remaining parity gaps between the legacy cc-agents kanban and the Spur Board Task Kanban (`docs/analysis/task-kanban-gap-analysis-v2.md`) so the live board fully replaces the generated `kanban.md` as the operator's daily driver.
## Scope

- In (the three open gaps from the v2 gap analysis; DnD, filters, and SSE sync are already at parity):
    - New Task panel: markdown editor with live-preview toggle for Background/Requirements + manual width resizing (gap 1).
    - Task detail panel: render `estimated_hours` and per-phase `impl_progress` bars from frontmatter (gap 2).
    - Workflow actions: channel-selection modal (agent channel + skip-dependencies) and server-side support for all action kinds — today only `run` is implemented and the rest return 404 (`apps/server/src/modules/task/handlers.ts`); includes the `task.action` contract extension in `packages/contracts/src/task.ts` (gap 3).
- Out:
    - Theming/dark-mode/responsive depth (W4, P2 scope) beyond what already ships.
    - SSE transport changes (already complete); board modules other than the Task Kanban.

### Approved follow-up — 2026-11-05

W2 / R4: add generation ownership to task-store responses, stale errors and unsubscription; preserve existing polling fallback while coalescing planning events. Shared cross-view transport and readiness belong to the new W3 child, not to duplicated stores.

## Acceptance Criteria

```gherkin
Feature: Task Kanban web parity

  Scenario: Board renders with columns for each task status
    Given the task kanban web module is loaded
    When the board renders
    Then a column exists for each canonical task status (backlog, todo, wip, testing, blocked, done, cancelled)

  Scenario: Task cards show WBS, name, and status
    Given a task exists in the corpus
    When the board loads task data
    Then each card displays the task's WBS number, name, and status badge

  Scenario: Drag-and-drop moves a task between status columns
    Given a task card is in the "todo" column
    When the user drags the card to the "wip" column
    Then the task's status transitions to "wip" via the server API

  Scenario: New task creation from the board
    Given the "New Task" button is clicked
    When the slide-out panel is filled and submitted
    Then a new task is created and appears on the board

  Scenario: Task detail panel opens on card click
    Given a task card is clicked
    When the detail panel loads
    Then the task's full frontmatter and body are displayed

  Scenario: SSE real-time sync updates the board without polling
    Given the board is connected via SSE
    When another client changes a task's status
    Then the board updates the card position without a page refresh

  Scenario: Task body is editable inline
    Given a task detail panel is open
    When the user edits the markdown body and saves
    Then the PATCH /tasks/{wbs}/body endpoint persists the change

  Scenario: Board is responsive for mobile and desktop
    Given the board is viewed on a mobile-width viewport
    When the layout adjusts
    Then the sidebar collapses and columns remain usable

  Scenario: Dark mode renders correctly
    Given the user's system preference is dark mode
    When the board renders
    Then daisyUI components use the dark theme

  Scenario: New Task panel offers markdown editing with live preview
    Given the New Task panel is open
    When the user toggles live preview on the Background or Requirements editor
    Then the markdown renders in preview mode and the panel width is manually resizable

  Scenario: Task detail shows estimate and implementation progress
    Given a task with estimated_hours and impl_progress in its frontmatter
    When the detail panel loads
    Then the estimate renders next to priority and per-phase progress bars render with status colors

  Scenario: Workflow actions prompt for a channel and reach the server
    Given a task detail panel is open
    When the user triggers a workflow action other than run
    Then a modal collects the agent channel and skip-dependencies choice
    And the server executes the action instead of returning 404

  @core
  Scenario: R13 — Task folder selection owns every committed response
    Given request A starts for one task folder before request B for a newly selected folder
    When B completes before either a successful or failed A and the final view unsubscribes
    Then only B can update visible state and callbacks from prior generations or a disposed subscription cannot overwrite it

  @core
  Scenario: R14 — Task refresh bursts retain eventual freshness
    Given one hundred planning events while task refresh work is in flight
    When the events are coalesced at the existing store boundary
    Then redundant identical requests do not overlap and the last visible state includes the final relevant change
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 0089 | Foundation: restore dnd-kit + markdown-editor deps and ADR for web interaction-library decisions | done |
| 0095 | Contextual workflow action buttons and cancel-confirm modal in the detail pane | done |
| 0101 | UI seam scaffolding + Button wrapper pilot (apps/web) | done |
| 0097 | SSE real-time sync replacing 5s polling, with connection indicator | done |
| 0103 | Spur rule: UI import + class-leak boundary enforcement (warning) | done |
| 0102 | Remaining UI wrappers + full apps/web refactor to ui.ts seam | done |
| 0092 | Task metadata pane: phase progress bars, tags, and created/updated dates | done |
| 0093 | New Task slide-out panel feeding the create endpoint | done |
| 0100 | Task Kanban UI parity v3: right-align status toggle group + right-docked resizable full-height detail panel (frontmatter skip, code-block styling) | done |
| 0099 | Task Kanban UI parity v2: status emoji/icons, lane-header status, default-hidden lanes, auto-fit lanes, popup detail, phase switcher, template-aware new task, and detail/action gaps | done |
| 0098 | Board UX polish: column sorting and visibility, auto-updating card timestamps, and multi-folder switch | done |
| 0096 | Drag-and-drop polish: dnd-kit migration with drop-zone feedback and animations | done |
| 0091 | Render and inline-edit task markdown body in TaskDetail with Save/Cancel | done |
| 0127 | sp-dev-run 0102 dogfood: fix sync-orphan, Solution section, cache hit rate | done |
| 0104 | Promote UI boundary rule to error + wire into pre-check gate + doc sync | done |
| 0094 | Task action server surface: POST /tasks/{wbs}/actions contract and orchestrator-runner binding | done |
| 0090 | Task body write API: PATCH /tasks/{wbs}/body contract, handler, and service | done |
| 0191 | Task Kanban parity closure: markdown editor, metadata render, workflow-action modal + server actions | done |
| 0219 | Tasks module button group: replace FSM-transition buttons with workflow-action buttons | done |
| 0218 | FeatureDetail right panel redesign: converge on TaskDetail architecture (MDEditor + metadata + action buttons) | done |
| 0203 | Kanban gap 3: task.action contract, server action table, channel modal (0191 wave B) | done |
| 0202 | Kanban gaps 1-2: NewTaskPanel markdown editor + TaskDetail metadata (0191 wave A) | done |
| 1162 | Sanitize raw HTML across Board Markdown previews | done |
| 1298 | Keep task-store refreshes owned by the latest folder and subscription | done |
<!-- END AUTO-GENERATED -->

## Notes

### Current reading — 2026-10-21

The original gap inventory is historical. Current implementation and any outstanding verification are represented by the linked tasks and feature receipt, not the old missing-feature list.

### Approved simplification follow-up — 2026-11-05

Robin approved this plan and requested feature updates/new features and implementation tasks on 2026-11-05; continued the same corpus conversion in the next message. Approval covers planning this scope, not deployment, new public verbs, new dependencies, gate weakening, or production data changes.

Plan: `docs/plans/2026-11-05-simplification-and-product-enhancement.md`. Review: `docs/reports/2026-11-05-codebase-review.md`. Historical scenarios, completed tasks and verification receipts remain intact; new scenarios describe follow-up work and do not retroactively certify implementation. Conditional cleanup remains unscheduled until the named decision/evidence gate is met.

- Deferred 2026-11-22: status drift not applied — tasks are all terminal but no feature-scoped verification receipt exists for the current tree. Follow-up: `/sp-dev-verify-all` (runs `spur feature verify` per feature), then `spur feature sync F7`.

### A83 forced-verification reconciliation — 2026-11-22

Observed by the saved read-only feature-sync dry-run: `L4.feature-receipt-run`; feature status was `active`. A valid completion receipt is not available for the current inputs. Running another feature’s full verification and repairing its implementation are outside this A83 corpus-reconciliation task; certification is explicitly deferred, not bypassed.

Follow-up: inspect the feature’s receipt findings, run `/sp-dev-verify --all --feature F7 --agent inline --auto --force --focus all --fix all`, then `spur feature sync F7`. No feature completion PASS or status override is asserted by this Notes entry.

## History

- 2026-07-25T19:33:17.902Z backlog → active (system)
- 2026-07-25T19:33:18.149Z active → verifying (system)
- 2026-10-10T07:30:27.693Z verifying → active (system)
- 2026-12-15T06:23:24.779Z active → verifying (system)
- 2026-12-15T06:23:26.003Z verifying → done (system)

