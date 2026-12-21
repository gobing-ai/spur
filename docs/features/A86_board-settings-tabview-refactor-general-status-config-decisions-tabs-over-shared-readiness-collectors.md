---
schema_version: 1
id: "A86"
name: "Board Settings tabview refactor: General, Status, Config, Decisions tabs over shared readiness collectors"
status: done
priority: P2
tags: []
created_at: "2026-12-19T00:58:31.490Z"
updated_at: "2026-12-21T18:41:02.167Z"
---

# A86: Board Settings tabview refactor: General, Status, Config, Decisions tabs over shared readiness collectors

## Goal

Give operators one read-only Board Settings surface for project readiness, environment, configuration and decision catalogs, driven by the same collectors the `spur` CLI uses so the web and `--json` never disagree. Settings becomes an extensible tab module: General, Status, Config, Decisions, Agents and Workflows, where adding a tab is one registry entry. The confirmed visual reference is `docs/prototypes/settings-refactor/index.html`.

## Scope

In scope:
- Settings tab registry with six tabs in order General, Config, Status, Decisions, Agents, Workflows.
- General tab: runtime info including actual gateway/backend uptime, A2A/MCP service and scoped path inventory, external dependencies (status, version via bounded probe, fix hint), Spur env vars from an extended `SPUR_ENV_VARS` registry with secrets shown as presence + length only.
- Status tab: one card per readiness source — `self status` sections, `agent status`, `decision status` — in a shared NounStatus envelope, with attention filter, JSON inspect and deep link.
- Config tab: today's General view renamed, restored from @gobing-ai/spur-v0.4.70 with syntax-highlighted YAML; config content redacted at the server boundary.
- Decisions tab: read-only catalog browser grouped by shared/project (decisions with file tooltips → answers/fallback, parameters, maker instructions, raw YAML).
- New read endpoints as oRPC contracts in `packages/contracts`, handlers via `implement(contract)`, logic in `packages/app` collectors shared with the CLI.
- Tab-id migration for `/board/settings/general` and its tests.
- Real-browser E2E (heavy) test over the built Board plus focused unit tests for redaction and envelope mapping.

Out of scope:
- Workflows tab behavior. Agent Fleet moves immediately after Agent Roles with aligned cards.
- New per-noun status verbs and dedicated cards are implemented by linked follow-up feature A861; MCP service health is shown in General/Self.
- Migrating the existing health-module `/project/configs` and `/project/workflows` handlers onto `implement(contract)` (follow-up feature A862).
- Any mutation from the Board: editing config, catalogs or env vars.
- Stitch-generated designs; operator feedback supersedes the original prototype where specified.

## Acceptance Criteria

```gherkin
Feature: Board Settings tabview refactor

  @core
  Scenario: R1 — Settings shows six tabs in a fixed order from one registry
    # covers: I16, I10, I11
    Given the local project Board is running
    When the operator opens Settings
    Then the tab bar shows General, Status, Config, Decisions, Agents and Workflows in that order
    And each tab is one entry in the Settings tab registry with its id, label and view
    And the Agents and Workflows tabs render the same views as before the refactor, including the workflow diagram and syntax-highlighted YAML

  @core
  Scenario: R2 — Tab ids are addressable and the general id now opens the new General tab
    # covers: I12
    Given the Settings tabs general, status, config, decisions, agents and workflows
    When the operator loads /board/settings/general, /board/settings/config and /board/settings/unknown
    Then general opens the new General tab, config opens the layered config view, and an unknown id opens the default General tab
    And the retired-route table and existing Settings links point to the tab ids that keep their meaning

  @core
  Scenario: R3 — Config tab shows the layered config files formerly under General
    # covers: I1
    Given a project with a global config and a project config file
    When the operator opens the Config tab and switches between the global and project files
    Then each file is shown with its path, existence, size, update time and syntax-highlighted content as the former General tab showed it

  @core
  Scenario: R4 — Config tab lists effective values with the winning layer
    # covers: I2
    Given a key set in the global config and overridden in the project config
    When the operator opens the effective values view on the Config tab
    Then the key shows the project value and names project as its winning layer, ordered default, global, project, env

  @core
  Scenario: R5 — General tab shows runtime information
    # covers: I3
    Given the Board is served by a running Spur gateway for a project
    When the operator opens the General tab
    Then it shows the Spur version, installation provenance, CLI entrypoint, project root, project database and gateway listener

  @core
  Scenario: R6 — General tab shows external dependencies with version, status and fix hint
    # covers: I4, I20
    Given git and bun are on PATH, rg is older than its minimum version and zg is missing
    When the operator opens the General tab
    Then each dependency row shows required or optional, its detected version, the minimum version and a ready, outdated or missing status
    And outdated or missing rows offer a copyable fix hint
    And version probing finishes within a bounded deadline and a probe that times out shows unavailable rather than blocking the tab

  @core
  Scenario: R7 — General tab lists Spur env vars from one registry
    # covers: I5, I21
    Given the Spur env var registry declares each variable's name, category, purpose, default and secret flag
    When the operator opens the General tab
    Then each registered variable is listed by category with its set or unset state, value, origin and purpose
    And unset variables can be hidden and the list can be filtered by name

  @core
  Scenario: R8 — Secret values never leave the server
    # covers: I5, I13, I23
    Given SPUR_MCP_TOKEN is set and the project config names a configured secret value
    When the Board requests the General and Config tab data
    Then the response carries only whether each secret is set and its length, and the config content has the configured secret replaced by its redaction marker
    And no response body from the Settings endpoints contains the secret value

  @core
  Scenario: R9 — Status tab shows one card per readiness source in a shared envelope
    # covers: I6, I7, I18
    Given the self, agent and decision readiness collectors
    When the operator opens the Status tab
    Then it shows one card per self status section plus agent and decision status, each with state, scope, summary, metrics, source command and duration
    And every card is built from the same NounStatus envelope that the matching spur status command returns with --json

  @core
  Scenario: R10 — Status cards can be filtered, inspected and followed to their page
    # covers: I6
    Given the Status tab shows ready, degraded and missing cards
    When the operator selects the needs-attention filter, opens a card's JSON view and follows its link
    Then only degraded and missing cards remain, the JSON view shows that card's envelope with a copy action, and the link opens the noun's Board page when one exists
    And the Status tab label carries the count of cards that need attention

  @core
  Scenario: R11 — Status covers only nouns that already own a status reader
    # covers: I8
    Given only self, agent and decision own a status command
    When the Status tab data is collected
    Then no new public spur status verb is added and the cards come only from existing readers

  @core
  Scenario: R12 — Decisions tab browses the decision catalog read-only
    # covers: I9
    Given the resolved decision catalog files under config/decisions
    When the operator opens the Decisions tab, filters by name and selects a decision
    Then the list groups decisions under their catalog file with its layer
    And the detail shows the question, the answers with the fallback marked, parameters, collapsible maker instructions and the raw YAML of its file
    And the tab offers no editing controls

  @edge
  Scenario: R13 — Decisions tab shows recorded maker reliability for the selected decision
    # covers: I24
    Given the decision ledger holds recorded outcomes for the selected decision
    When the operator views the decision
    Then it shows samples, accepted rate, fallback rate and p50 duration from the existing reliability reader, or states that no outcomes are recorded

  @core
  Scenario: R14 — New Settings endpoints are typed contracts served from shared collectors
    # covers: I7, I18
    Given the General, Status, Config effective-values and Decisions data endpoints
    When the server serves them
    Then each is an oRPC contract in packages/contracts implemented with implement(contract), and its data comes from a packages/app collector the CLI also calls

  @core
  Scenario: R15 — Settings tabs follow the Board design system in both themes
    # covers: I14
    Given the dark and light Board themes
    When the operator views each new Settings tab
    Then it uses the DESIGN.md tokens and daisyUI components, matches the confirmed prototype layout, and supports keyboard tab navigation with arrow, Home and End keys

  @core
  Scenario: R16 — A real browser proves the Settings tabs end to end
    # covers: I15
    Given a production-shaped Board build served with seeded project data
    When the heavy browser test opens every Settings tab, uses the filters and opens the JSON and raw YAML views
    Then each tab renders its data with no console errors and no seeded secret value appears in the page or network responses
    And the run leaves screenshots of each tab as a repeatable artifact

  @home-node
  Scenario: R17 — Settings refactor work is planned before implementation
    # covers: I17
    Given the Board Settings tabview refactor
    When it is planned
    Then it is feature A86 under A8 with acceptance criteria, a design satellite and decomposed tasks before any implementation task starts
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1625 | Settings General tab: runtime, dependency versions, env registry and boundary redaction | done |
| 1628 | Settings tabs design-system pass and real-browser E2E | done |
| 1627 | Settings Decisions tab: read-only catalog browser with maker reliability | done |
| 1624 | Settings tab registry, routing migration and Config tab with effective values | done |
| 1626 | Settings Status tab over a shared NounStatus envelope | done |
| 1630 | Settings feedback: restore syntax-highlighted Config and refine General, Decisions, Agents | done |
<!-- END AUTO-GENERATED -->

## Notes

First-round operator feedback (2026-12-18) supersedes the original UI-specific expectations in R1, R4, R5, R7, R9, R11, R12 and R15. Task 1630 owns the revised visible tab behavior and browser proof. Feature A861/task 1631 owns the new per-noun CLI and Board status surface. Original scenario identities remain for historical task traceability; their amended criteria are covered by the follow-up tasks.

## History

- 2026-12-19T02:44:45.533Z backlog → active (system)
- 2026-12-21T18:41:00.849Z active → verifying (system)
- 2026-12-21T18:41:02.167Z verifying → done (system)

