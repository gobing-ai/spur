---
schema_version: 1
id: "A89"
name: "Retire the Integrations Board module into Settings, Observability and the gateway page"
status: done
priority: P2
tags: []
created_at: "2026-12-23T06:39:14.145Z"
updated_at: "2026-12-23T08:27:36.060Z"
---

# A89: Retire the Integrations Board module into Settings, Observability and the gateway page

## Goal

Retire the Board's **Integrations** module and keep its useful content where operators already look for it: protocol surface state and agent configuration in **Settings**, MCP and A2A activity in **Observability**, and MCP client setup on the **Spur gateway page**. Each fact is shown in one place, existing links keep working, and a Board without a gateway can still tell an operator how to connect a client.

## Scope

**In scope**
- Remove the `integrations` web module, its navigation entry, icon and tests; redirect its old links.
- Settings › General: the Services section also covers gateway MCP state, the config diagnostic, the gateway-without-project-MCP warning and the project's stdio connection command.
- Settings › Agents: A2A members with credential state, card inspection and request examples; per-agent MCP readiness.
- Observability › MCP: tool catalog facts merged into Tool Detail, exposure findings, and the remaining MCP usage diagnostics.
- Observability › A2A: the cooperation sequence as a new section, plus intake, refusal, task and event diagnostics.
- Gateway page: an MCP icon opening a right-docked dialog with per-agent client config, the gateway command and a discovery probe.
- Design documents that describe the moved views.

**Out of scope**
- Changes to the `integrations` server routes, contracts, service or activity ledger.
- New `spur` nouns, verbs or flags.
- Project usage, recent calls or A2A members on the gateway page, which covers the whole machine.
- Showing Surfaces in Projects › Fleet.
- Redesigning existing Settings, Observability or gateway content beyond the sections that receive moved views.

## Acceptance Criteria

```gherkin
Feature: Retire the Integrations Board module into Settings, Observability and the gateway page

  @core
  Scenario: R1 — Board navigation no longer offers an Integrations module
    # covers: I1
    Given a Board served from the current build
    When an operator opens the navigation
    Then no Integrations entry is listed
    And every other built-in module keeps its place in the order

  @core
  Scenario: R2 — Old Integrations links open the matching new location
    # covers: I10
    Given a saved link to /integrations with no tab, or with tab summary, mcp or a2a
    When the operator opens it
    Then no tab and tab summary open Settings on the General tab
    And tab mcp opens Observability on the MCP tab
    And tab a2a opens Observability on the A2A tab with the link's sequence filters kept

  @core
  Scenario: R3 — Settings General shows every protocol surface once in Services
    # covers: I2, I3
    Given a project served under a gateway with MCP and A2A configured
    When the operator opens Settings › General
    Then the Services section shows the gateway endpoint, the gateway MCP, the project MCP and the A2A listener with state, URL and auth variable name
    And no second section repeats those surfaces
    And a config diagnostic or a gateway-on, project-MCP-off mismatch is shown as a warning with its remedy

  @core
  Scenario: R4 — A Board without a gateway still offers a client connection command
    # covers: I11
    Given a project served without a gateway and with its MCP surface on
    When the operator opens Settings › General
    Then the MCP service shows a copyable stdio command naming the project's MCP URL
    And the command contains no token value

  @core
  Scenario: R5 — Observability MCP lists the full tool catalog in one table
    # covers: I2, I5
    Given a project that advertises MCP tools, some of them never called in the selected range
    When the operator opens Observability › MCP
    Then one tool table lists every advertised tool with its origin, read or write class, outcomes, latency and last call
    And tools without calls are listed even when the range has no calls at all
    And each tool's input schema can be opened from its row
    And called tools that are no longer advertised are marked as unadvertised

  @core
  Scenario: R6 — Observability MCP keeps the remaining MCP diagnostics
    # covers: I7
    Given recorded MCP activity and at least one tool exposure problem
    When the operator opens Observability › MCP
    Then exposure findings are visible with their file, reason and remedy
    And resource templates and reads, repeated failures, recent calls and calls by actor are available in a collapsed diagnostics section
    And all of them follow the module's selected time range

  @core
  Scenario: R7 — Observability A2A shows the cooperation sequence as its own section
    # covers: I8
    Given recorded messages between agents
    When the operator opens Observability › A2A
    Then a cooperation sequence section shows the same lifelines, arrows, filters and tooltips the Integrations module showed
    And the sequence follows the module's selected time range unless its own time filter is set
    And the warning for an A2A listener that no member serves is shown there

  @core
  Scenario: R8 — Observability A2A keeps the A2A activity diagnostics
    # covers: I8, I9
    Given recorded A2A intake, refusals, tasks and events
    When the operator opens the diagnostics section of Observability › A2A
    Then intake by member, auth refusals, A2A tasks with their trace and inbox links, and recent events are listed

  @core
  Scenario: R9 — Settings Agents shows A2A members and MCP readiness
    # covers: I7, I9
    Given a project with inbound and outbound A2A members
    When the operator opens Settings › Agents
    Then each inbound member shows its role, write fence, card URL, on-demand Agent Card and request examples
    And each outbound member shows its target and its credential variable name with set or unset, never its value
    And each supported coding agent shows its MCP readiness, or a not-reported note when the server cannot report it

  @core
  Scenario: R10 — The gateway page offers MCP client setup behind a new icon
    # covers: I6
    Given a running gateway with its MCP endpoint on
    When the operator activates the MCP icon in the gateway page header
    Then a right-docked dialog opens with a config for each supported coding agent over the stdio bridge and over HTTP
    And it shows the gateway command and a discovery probe, each with a copy control
    And it names the credential variable without showing its value
    And Escape or the close control closes it and returns focus to the icon

  @core
  Scenario: R11 — Design documents describe the new locations
    # covers: I12, I13
    Given the module folder has been removed
    When the documentation and source are checked
    Then the design index and satellites describe the moved views at their new locations
    And no source file imports from the removed module folder

  @edge
  Scenario: R12 — A failed read affects only its own section
    # covers: I3, I5, I8, I9
    Given the integrations status or usage read fails
    When the operator opens Settings › General, Settings › Agents, Observability › MCP or Observability › A2A
    Then the section that needs the read shows a diagnostic
    And the rest of the tab still renders its own data

  @edge
  Scenario: R13 — The gateway MCP dialog explains a disabled endpoint
    # covers: I6
    Given a running gateway with its MCP endpoint off
    When the operator opens the MCP dialog
    Then it states that the endpoint is off and how to enable it
    And it offers no client config that cannot work
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1697 | Add MCP client setup to the gateway page | done |
| 1698 | Move the MCP tool catalog and A2A sequence into Observability | done |
| 1699 | Show protocol surfaces, A2A members and MCP readiness in Settings | done |
| 1700 | Remove the Integrations module and prove the new locations | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-23T06:55:13.493Z backlog → active (system)
- 2026-12-23T08:27:35.197Z active → verifying (system)
- 2026-12-23T08:27:36.060Z verifying → done (system)

