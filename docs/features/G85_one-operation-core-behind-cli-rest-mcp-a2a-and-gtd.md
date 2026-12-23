---
schema_version: 1
id: "G85"
name: "One operation core behind CLI, REST, MCP, A2A and GTD"
status: done
priority: P2
tags: []
created_at: "2026-12-23T00:18:10.940Z"
updated_at: "2026-12-23T17:45:33.583Z"
---

# G85: One operation core behind CLI, REST, MCP, A2A and GTD

## Goal

Make each Spur operation one definition with one handler, so a call behaves the same whether it comes from the CLI, the REST API, an MCP tool, an A2A message or GTD.

Today the same work is defined more than once. The fleet uses the SpurOp registry while the Board queue uses separate task and feature action maps, and their `verify` commands already differ. Task transitions share one guard, but each transport builds its own policy around it. Work run in a host session has no operation identity, so it cannot be followed like fleet work. ADR-163 sets the boundary; this feature proves it with one agent-work operation (`task.run`) and one direct operation (`task.transition`).

## Scope

- In:
  - One closed operation catalog in `packages/app`: id, input and result schema, effect class, handler, done condition and allowed surfaces.
  - A call context with origin, caller, idempotency key and optional parent operation.
  - `task.run` as the agent-work pilot across the existing CLI, REST, MCP, A2A and GTD entry points, including host-session runs.
  - `task.transition` as the direct pilot across CLI, REST and MCP, with claim, structural and verdict checks assembled in the shared handler.
  - The SpurOp registry derived from the catalog, and the overlapping `run`, `refine`, `verify` and `evaluate` entries removed from the Board action maps.
  - Slash-command text for catalogued operations rendered from the catalog instead of hard-coded in planning, readiness, handoff and Board recovery code.
  - Operation identity stored on existing run metadata, `inbox_messages.op` and events.
  - One end-to-end parity check, and one live GTD-dispatched `task.run`.
  - Correcting the stale `proposed` status in `docs/design/spur-op-dispatch.md` and documenting the catalog contract.
- Out:
  - New public CLI verbs, REST routes or MCP tools; each needs separate operator consent (ADR-051).
  - Registering Board-only actions such as `plan`, `decompose` and `brainstorm`; they keep working unchanged.
  - Plain reads and local commands such as `init` and `doctor`.
  - An operations table, a generic command bus, or generating surfaces from the catalog.
  - Migrating other operations before both pilots pass.
  - The Board view of operations (E72 child feature).

## Acceptance Criteria

```gherkin
Feature: One operation core behind CLI, REST, MCP, A2A and GTD

  @core
  Scenario: R1 — An operation is defined once and unknown operations are refused
    # covers: I1
    Given the catalog defines task.run and task.transition
    When a caller submits an uncatalogued operation or input that fails the row's schema
    Then the call is refused with a stable code and a reason naming the operation or field
    And no run, inbox row or corpus write is created

  @core
  Scenario: R2 — Every agent-work caller renders the same command
    # covers: I5
    Given the same task and options
    When verify is requested from the Board queue and from the fleet
    Then both receive the command rendered from the one catalog row
    And no second map defines the run, refine, verify or review command

  @core
  Scenario: R3 — task.run has the same meaning from every existing entry point
    # covers: I2, I3
    Given a ready task
    When it is started through the CLI, REST, MCP, A2A or GTD entry point
    Then each start records operation task.run with its origin and caller
    And each reports done only when the corpus meets the row's done condition

  @core
  Scenario: R4 — A host-session run carries an operation identity
    # covers: I3
    Given an operator runs a task pipeline in the host session
    When the run starts
    Then its run record carries a task.run operation id
    And the run is not sent through the inbox

  @core
  Scenario: R5 — Nested calls do not create a second operation
    # covers: I2, I9
    Given a task.run operation whose agent starts the task pipeline
    When the nested pipeline run is recorded
    Then it carries the original operation id as its operation or parent
    And the request counts as one task.run

  @core
  Scenario: R6 — task.transition applies the same guards from CLI, REST and MCP
    # covers: I4
    Given a task without a passing verdict
    When done is requested without an override from the CLI, REST and MCP
    Then all three are refused with the same guard code and reason
    And the task file is unchanged

  @core
  Scenario: R7 — A live claim blocks a transition the same way on every surface
    # covers: I4, I8
    Given a task with a live claim held by another caller
    When the CLI, REST and MCP request a transition without the claim's token
    Then all three are refused with the same claim code
    And the claim stays active
    And the claim holder's own token is accepted by the CLI and MCP

  @core
  Scenario: R8 — A direct operation needs no fleet or server
    # covers: I1, I4
    Given no server is running and the fleet is disabled
    When task.transition is requested from the CLI
    Then it completes synchronously in-process
    And no inbox message is created

  @core
  Scenario: R9 — Repeating a keyed operation does not repeat its effect
    # covers: I2
    Given a task.run accepted with an idempotency key
    When the same operation is sent again with that key
    Then the original operation is returned
    And no second execution starts

  @core
  Scenario: R10 — A surface cannot call an operation it is not allowed to expose
    # covers: I1
    Given a catalog row that does not list a surface
    When that surface submits the operation
    Then it is refused before the handler runs

  @core
  Scenario: R11 — The parity check produces repeatable evidence
    # covers: I6
    Given an isolated project fixture
    When the end-to-end parity check runs both pilots through their entry points
    Then it writes an artifact comparing effect, refusal and record per surface
    And any difference fails the check

  @core
  Scenario: R12 — GTD completes one live task.run
    # covers: I7
    Given the fleet is enabled and one small eligible todo task exists
    When GTD dispatches it
    Then a stored task.run operation links to the member run
    And the operation reports done only after the task is done with a PASS verdict
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1687 | Prove operation parity end to end and complete one live GTD task.run | done |
| 1685 | Give every task.run start one operation identity and pass it to nested runs | done |
| 1686 | Move task.transition policy into one shared direct handler | done |
| 1684 | Add the operation catalog and derive SpurOp and Board commands from it | done |
<!-- END AUTO-GENERATED -->

## Notes

- Decision: ADR-163. Extends G84 (SpurOp).
- Order: `task.run` pilot, `task.transition` pilot, parity check, live GTD proof. E722 depends on this feature.
- Duplicate maps at planning time: `packages/app/src/services/task-service.ts` (`TASK_ACTION_COMMANDS`), `packages/app/src/services/feature-service.ts` and `packages/app/src/services/spur-op.ts`.

## History

- 2026-12-23T01:11:41.018Z backlog → active (system)
- 2026-12-23T17:45:32.054Z active → verifying (system)
- 2026-12-23T17:45:33.583Z verifying → done (system)

