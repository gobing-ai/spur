---
schema_version: 1
id: "K47"
name: "Project fleet operations: --all lifecycle, pinned ports, and gateway card redesign"
status: done
priority: P2
tags: []
created_at: "2026-12-11T06:42:49.654Z"
updated_at: "2026-12-12T03:34:17.754Z"
---

# K47: Project fleet operations: --all lifecycle, pinned ports, and gateway card redesign

## Goal

Make the registered Spur projects operable as one fleet. One CLI command stops or starts every local project serve, so a daemon rebuild rolls every project onto the new binary. An operator can pin a stable port per project in `~/.config/spur/projects.json`, and start always honors it. The gateway home page shows each project's live state at a glance and offers start/stop/restart controls.

## Scope

**In scope**
- `--all` for `spur projects start` and `spur projects stop` (local entries only; per-project results; nonzero exit on any failure).
- `bun run restart-daemon` switches to `projects stop --all`.
- Additive `preferredPort` field on projects.json entries (schema_version stays 1), honored strictly by CLI start and gateway lazy start, set or cleared through `spur projects add --port`.
- Ownership-boundary amendment to ADR-037 plus design-satellite updates: what projects.json owns versus `.spur/config.yaml`.
- Gateway card redesign: name, live state and Board link shown directly; tooltip badges for port/prefix/path/host; start/stop/restart icon buttons.
- Guarded gateway endpoints POST `/api/projects/{start,stop,restart}`; liveness-based running state in cards and `/api/health`.
- `sp:spur-cli` projects reference updated together with the CLI flags (ADR-038).

**Out of scope**
- Moving per-project behavior config (`.spur/config.yaml`, rosters, executors) into projects.json (ADR-116/0685).
- A projects.json schema_version 2 migration.
- Lifecycle control of remote projects from this machine.
- A gateway-wide "restart all" button (the CLI `--all` covers fleet rollouts).

## Acceptance Criteria

```gherkin
Feature: Project fleet operations: --all lifecycle, pinned ports, and gateway card redesign

  @core
  Scenario: R1 — projects stop --all stops every local project serve and skips remote entries
    # covers: I1
    Given a registry with two running local projects, one stopped local project and one remote entry
    When the operator runs spur projects stop --all --json
    Then each running local project is stopped through the ownership-verified stop and its port is reset to 0
    And the stopped local project is reported as an idempotent success
    And the remote entry is reported as skipped and is not probed or signaled
    And the command exits 0 with one result row per registry entry

  @core
  Scenario: R2 — projects stop --all exits nonzero when any stop is refused
    # covers: I1
    Given a registry where one local entry's port is held by a listener that does not prove that project's identity
    When the operator runs spur projects stop --all
    Then the other local projects are still stopped
    And the refused entry keeps its port and its result row carries the refusal reason
    And the command exits 1

  @core
  Scenario: R3 — projects start --all starts every local project and skips remote entries
    # covers: I2
    Given a registry with one stopped local project, one running local project and one remote entry
    When the operator runs spur projects start --all --json
    Then the stopped project is started and reported with its port and gateway URL
    And the running project is reported as alreadyRunning
    And the remote entry is reported as skipped
    And the command exits 0, or exits 1 when any local start fails while the remaining starts still run

  @core
  Scenario: R4 — --all refuses to combine with a target, --port or --gateway
    # covers: I2
    Given the projects start and stop commands
    When the operator passes --all together with a target, or start --all together with --port or --gateway
    Then the command exits 1 with an actionable message naming the conflicting arguments
    And no project is started or stopped

  @core
  Scenario: R5 — restart-daemon stops every project serve after rebuilding
    # covers: I3
    Given the root package.json restart-daemon script
    When it runs after rebuilding the CLI bundle and kickstarting the gateway
    Then it invokes spur projects stop --all instead of stopping only the current project
    And the next gateway request to any project lazily starts a serve from the rebuilt binary

  @core
  Scenario: R6 — A projects.json entry can carry a pinned preferredPort without a schema version bump
    # covers: I4
    Given a projects.json with schema_version 1 and an entry carrying preferredPort 3101
    When the registry loads and later rewrites the file
    Then the entry keeps preferredPort 3101 and schema_version stays 1
    And an entry without preferredPort loads unchanged

  @core
  Scenario: R7 — Start binds the pinned port and never silently moves to another port
    # covers: I5
    Given a local entry with preferredPort 3101
    When the project is started from the CLI or lazily by the gateway while port 3101 is free
    Then the serve binds 3101 and the runtime port becomes 3101
    And when port 3101 is held by another process the start fails naming port 3101 and its holder state, leaving the runtime port at 0

  @core
  Scenario: R8 — Band allocation never hands out another entry's pinned port
    # covers: I5
    Given entry A pins preferredPort 3000 and is stopped
    When an unpinned entry B is started
    Then B is allocated a band port other than 3000

  @core
  Scenario: R9 — projects add --port sets, validates and clears the pinned port
    # covers: I6
    Given a registered local project
    When the operator runs spur projects add <path> --port 3101
    Then the entry's preferredPort becomes 3101
    And --port 0 clears the pin
    And a port outside 1024–65535, equal to the gateway port, or pinned by another local entry is refused with an actionable message and the registry is unchanged

  @core
  Scenario: R10 — The projects.json ownership boundary is recorded in the ADR and design satellite
    # covers: I7
    Given ADR-037 and the project-switcher and project-gateway design satellites
    When the ownership boundary is documented
    Then ADR-037 carries an amendment listing the fields projects.json owns: name, path, host, prefix, preferredPort and runtime port
    And it states that per-project behavior config stays in .spur/config.yaml, citing ADR-116 and task 0685
    And the satellites describe preferredPort semantics and the --all verbs

  @core
  Scenario: R11 — Gateway project cards show name, live state and the Board link at a glance
    # covers: I8, I9
    Given the gateway home page with one running and one stopped local project
    When the page renders
    Then each local card shows the project name as the Board link and a status dot with the text Running or Stopped
    And the state comes from a liveness probe, so a registry entry whose port is nonzero but not listening shows Stopped
    And /api/health reports running from the same liveness probe

  @core
  Scenario: R12 — Secondary project facts are icon badges with tooltips
    # covers: I10
    Given a local card and a remote card on the gateway home page
    When the operator hovers or focuses a badge
    Then the local card exposes port (marked pinned when preferredPort is set), gateway prefix and path as badges whose tooltip and accessible name carry the full value
    And the remote card exposes its host and port badge instead of a prefix

  @core
  Scenario: R13 — Card icon buttons start, stop and restart a local project through guarded gateway endpoints
    # covers: I11
    Given the gateway serving a stopped local project
    When the operator clicks the start icon button on its card
    Then the page POSTs /api/projects/start, the project starts and the card shows Running
    And stop and restart buttons call /api/projects/stop and /api/projects/restart with the same ownership-verified stop
    And the endpoints apply the same edge guard as /api/projects/remove, refusing a cross-origin request with 403
    And remote cards render no lifecycle buttons, and the endpoints refuse a remote entry with an actionable message

  @core
  Scenario: R14 — Lifecycle buttons are accessible and give feedback
    # covers: I12
    Given a local card's lifecycle buttons
    When the operator activates one with the keyboard
    Then each button has an aria-label naming the action and project and is reachable by Tab
    And the button is disabled with a busy indicator while the request is in flight
    And a failed request shows the endpoint's error message on that card without reloading the page

  @core
  Scenario: R15 — The spur-cli projects reference documents the new flags in the same change
    # covers: I13
    Given the sp:spur-cli projects reference and the CLI parity check
    When --all and add --port ship
    Then the reference documents both flags and the parity check passes
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1569 | projects start/stop --all and restart-daemon fleet stop | testing |
| 1570 | Pinned preferredPort in projects.json honored by every start path | todo |
| 1571 | Gateway project cards: live state, tooltip badges and lifecycle icon buttons | todo |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-11T07:40:51.733Z backlog → active (system)
- 2026-12-12T03:34:14.697Z active → verifying (system)
- 2026-12-12T03:34:17.754Z verifying → done (system)

