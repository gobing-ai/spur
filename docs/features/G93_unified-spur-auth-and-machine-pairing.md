---
schema_version: 1
id: "G93"
name: "Unified Spur auth and machine pairing"
status: done
priority: P2
tags: []
created_at: "2026-12-24T01:17:39.605Z"
updated_at: "2026-12-25T00:34:08.457Z"
---

# G93: Unified Spur auth and machine pairing

## Goal

Every Spur surface accepts one scoped, expiring credential model, and an operator connects two known machines with a single approval. After that approval, each machine's projects and fleet members appear on the other, stay current, and are reachable through the local gateway, without exported URLs or shared tokens.

## Scope

**In scope**

- One `server.auth` credential model for MCP, A2A, `/api/*`, the gateway and the Board, built on the existing bearer guard and caller registry.
- An `api` scope, Board sign-in, default expiry and an optional project limit on callers.
- Authentication of Spur's own API callers and of the gateway's project lifecycle routes.
- One-release compatibility: old MCP and A2A settings keep working, and unauthenticated loopback `/api/*` calls warn before the following release refuses them.
- `spur projects pair` and `spur projects unpair` with named options only; approval through SSH or a short-lived, single-use invite code.
- Mutual per-pair tokens in private storage, over a Spur-managed TLS listener with a pinned certificate.
- Import and sync of the peer's own projects and fleet members, and gateway routing to them.
- The ADR that amends ADR-151 and extends ADR-162, plus the owning design, config and CLI contracts.

**Out of scope**

- Network scanning and any trust granted without operator approval.
- OAuth, mTLS client identity, an identity provider and multi-tenant isolation.
- Changing existing positional commands.
- Sharing a peer's own imported entries with a third machine.
- Scoped callers using generic manifest MCP tools, which is a separate feature.
- Automatic pull-worker setup for a machine that cannot be reached back.
- Installing or upgrading Spur on the other machine.

## Acceptance Criteria

```gherkin
Feature: Unified Spur auth and machine pairing

  @core
  Scenario: R1 — One credential model authorizes every surface
    # covers: I1, I2, I3
    Given an operator token under server.auth and callers holding different scopes
    When they call MCP, A2A, the project API and the gateway
    Then the operator token is accepted on every surface
    And each caller succeeds only on the surfaces its scopes allow
    And a caller without the api scope is refused on every /api/* route except bare liveness

  @core
  Scenario: R2 — Old auth settings keep working for one release
    # covers: I8
    Given a config that uses only server.mcp.authEnv and server.a2a.authEnv
    When the server starts and existing clients connect
    Then those clients still succeed on the surface their token had before and gain no other surface
    And one warning names the replacement setting without printing a token

  @core
  Scenario: R3 — Uncredentialed API calls warn locally and are refused from elsewhere
    # covers: I3, I8
    Given the default configuration of the first release
    When a call without a credential reaches /api/* on loopback and on an external listener
    Then the loopback call succeeds with a recorded deprecation warning
    And the external call is refused before any handler runs
    And a call arriving through a tunnel on this machine is treated as external
    And setting the local policy to require refuses the loopback call as well

  @core
  Scenario: R4 — Board works after one sign-in
    # covers: I4
    Given the local policy is require and a browser with no session
    When the operator signs in to the Board with the operator token
    Then pages, actions and live event streams work directly and through the gateway
    And page script cannot read the session and a cross-site write is refused
    And signing out ends access for that browser

  @core
  Scenario: R5 — Callers expire by default and can be limited to projects
    # covers: I6, I7, I23, I24
    Given a caller issued without an expiry option and a caller limited to one project
    When the first passes its default lifetime and the second calls another project
    Then both calls are refused on every surface
    And a process that does not understand project limits rejects the registry instead of ignoring the limit

  @core
  Scenario: R6 — Spur's own commands and gateway controls authenticate
    # covers: I21, I22
    Given the local policy is require
    When project start, stop, restart, status and remote dialog commands run
    Then they succeed with the machine-local credential and need no operator setup
    And the same gateway lifecycle routes refuse a caller without a credential

  @core
  Scenario: R7 — Pairing by SSH connects two machines with one command
    # covers: I5, I9, I12, I13, I19, I25
    Given two machines running Spur where one has SSH access to the other
    When the operator runs spur projects pair with a host option and no port
    Then the gateway schema default port is used and each side stores its own scoped token for the other
    And stored credentials are private to the user and no token appears in output, logs or process arguments
    And running the same command again refreshes the pair without creating a second one

  @core
  Scenario: R8 — Pairing by invite code works once and expires quickly
    # covers: I10, I12, I15
    Given an invite code shown on the other machine
    When it is used once, used again, used late, or guessed repeatedly
    Then only the first timely use creates a pair
    And every other attempt is refused without revealing why the code failed
    And a reachable machine that was never approved is never trusted

  @core
  Scenario: R9 — Peer traffic is encrypted and pinned
    # covers: I14
    Given a paired machine on a plain LAN address
    When the peer connects, a different certificate is presented, or an unencrypted request is sent
    Then only the connection with the pinned certificate carries a credential
    And the peer listener serves no Board page and no uncredentialed route except the pairing exchange

  @core
  Scenario: R10 — Dry run shows the plan and changes nothing
    # covers: I9
    Given an unpaired machine
    When the operator runs spur projects pair with the dry-run and json options
    Then the output lists the scopes, projects and members that would be registered
    And both machines' stored state is unchanged

  @core
  Scenario: R11 — Unpair revokes access even when the peer is offline
    # covers: I11, I19
    Given a paired machine that cannot be reached
    When the operator runs spur projects unpair with a host option
    Then the peer's token is refused here on the next request and its imported entries are removed
    And the result says what still has to be revoked on the other machine

  @core
  Scenario: R12 — Peer projects and members appear and stay current
    # covers: I16, I18
    Given a paired machine with projects and fleet members
    When they are added, changed, removed or go offline on the peer
    Then this machine shows the change after the next sync and marks missing entries unavailable
    And work can be sent to an imported member without an exported URL variable
    And hand-written entries are unchanged and entries the peer imported from elsewhere are not shown

  @core
  Scenario: R13 — Gateway routes to a paired project within the caller's rights
    # covers: I17
    Given an imported project and local callers with different scopes
    When they open it through the local gateway
    Then allowed calls reach the peer with the pair's credential and others are refused locally
    And no local token or session cookie is sent to the peer
    And an expired, revoked or offline peer returns a clear error naming the peer

  @core
  Scenario: R14 — Decisions and contracts match the shipped behavior
    # covers: I19, I26
    Given the accepted decision that amends remote proxying and gateway access control
    When the CLI, config, gateway, MCP and A2A contracts are checked against the implementation
    Then they agree and the generated schema and command references are current
    And existing positional commands behave as before
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1709 | Import, sync and route a paired machine's projects through the gateway | done |
| 1706 | Add Board sign-in with a session that covers event streams | done |
| 1711 | Prove unified auth and pairing end to end and align the contracts | done |
| 1710 | Deliver work to imported fleet members through the local gateway | done |
| 1708 | Pair over SSH, refresh pairs and unpair | done |
| 1705 | Require credentials on the project API and gateway controls | done |
| 1704 | Unify MCP and A2A credentials under server.auth with expiry and project limits | done |
| 1707 | Pair two machines by invite code over a pinned TLS listener | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-24T08:19:58.332Z backlog → active (system)
- 2026-12-25T00:34:07.777Z active → verifying (system)
- 2026-12-25T00:34:08.457Z verifying → done (system)

