---
schema_version: 1
id: "G92"
name: "Universal agent hub: authenticated outbound workers and task claims"
status: done
priority: P1
tags: []
created_at: "2026-12-21T03:32:57.950Z"
updated_at: "2026-12-24T04:57:30.762Z"
---

# G92: Universal agent hub: authenticated outbound workers and task claims

## Goal

An always-on Spur gateway provides a secure, common outbound client profile for local coding agents and remote agents behind NAT. Authenticated agents can dispatch work, receive work without accepting an incoming connection, and claim corpus tasks with exclusive, recoverable ownership. Extend G9's cross-machine A2A transport and G91's gateway delegation using the existing G81/G82 A2A task, inbox, MCP and receipt contracts.

## Scope

**In scope**

- Fail-closed protocol listener and gateway forwarding on external exposure.
- Machine-local, scoped, revocable per-caller credentials and verified audit identity across both gateway and project routes, retaining the legacy operator token.
- Pull-only fleet members, using durable keyed inbox requests, fenced leases, heartbeats and completion over MCP and an advertised Spur A2A extension; reuse standard A2A send/get/cancel and outcome projection.
- Exclusive corpus task claim, lease renewal, release and recoverable status transition through existing guards, including stale-owner rejection.
- Authenticated pinned upstream a2a-cli v0.5.0 interoperability and a repeatable redacted artifact.
- Versioned protocol client profile and read-only remote-hub doctor checks.
- ADR-051 public-surface approval and corresponding ADR/design/config/generated contract alignment.

**Out of scope**

- Hosted bot execution platform, cloud-specific tunnels, launchd setup, remote push notifications, SSE streaming, additional standard A2A wire bindings and multi-tenant isolation.
- Replacing the Markdown corpus, inbox or existing A2A task service; bypassing normal verification gates or remote-writer fencing.
- Editing consumer bot-workspace or the read-only local vendor mirror without separate authorization.

## Acceptance Criteria

```gherkin
Feature: Universal agent hub: authenticated outbound workers and task claims

  @core
  Scenario: R1 — External listeners and forwarding fail closed
    Given enabled MCP or A2A with an absent token or unauthenticated mode
    When a listener binds externally or the gateway forwards to an unsafe project protocol
    Then the operation is refused before executing protocol work with a surface-specific remedy
    And valid configuration and direct loopback behavior pass

  @core
  Scenario: R2 — Scoped caller identity survives forwarding
    Given two caller credentials with distinct scopes
    When they invoke gateway root, prefixed and direct project protocol routes
    Then scoped actions alone succeed and forged actor metadata confers no authorization
    And rotation and revocation take effect immediately and audit receipts identify the verified caller
    And credentials do not appear in evidence and the legacy operator token works

  @core
  Scenario: R3 — Pull member completes through outbound-only worker
    Given a pull-only member with a keyed queued request
    When authenticated workers contend for the request, renew the lease and submit an outcome
    Then only the bound caller can claim and its outcome appears in the existing receipt and A2A task projection
    And replay is idempotent, stale tokens are rejected and an expired claimed turn is never resent

  @core
  Scenario: R4 — Corpus task claim fences competing workers
    Given an eligible todo task and concurrent CLI and MCP claim requests
    When the callers contend and the winner's lease expires or is released
    Then exactly one active owner succeeds and other callers receive already-claimed
    And recovery preserves wip evidence, issues a new fence and rejects old-owner writes
    And guarded completion still requires verification PASS

  @core
  Scenario: R5 — Pinned upstream CLI interop
    Given a real test hub and upstream a2a-cli v0.5.0 with a credential helper
    When card get, send, task get and cancel are executed
    Then authenticated responses and task states agree with the durable ledger
    And the card advertises no push or streaming and a redacted repeatable proof is retained

  @core
  Scenario: R6 — Portable profile and status-only diagnosis
    Given a versioned client profile shared by local and remote agents
    When agent doctor checks a healthy hub and hubs with reachability, host, authentication or scope failures
    Then distinct statuses are reported without mutation or credential disclosure
    And the profile supports the outbound worker and corpus claim loops

  @core
  Scenario: R7 — Approved and documented surface
    Given operator consent for the proposed public interfaces before implementation
    When the implementation and owning contract documents are verified
    Then the public CLI, MCP, A2A extension, profile and generated contracts agree
    And the applicable gates pass
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1656 | Universal agent hub: per-caller auth, pull lane and task claim for any local or remote agent | done |
| 1701 | Fix fleet member lifecycle reporting: hook calls the removed spur agent report verb | todo |
<!-- END AUTO-GENERATED -->

## Notes

Follow-up to G9/G91 (cross-machine transport), G81/G82/G84 (dispatch and typed operations), B92 (guarded MCP corpus tools), J94 (auth observability), K41/K43/K44 (gateway MCP). Task 1656 owns concrete design and execution evidence. Existing completed feature acceptance contracts retain their historical scope; this feature owns the new behavior. Public additions require the documented ADR-051 consent before implementation.

## History

- 2026-12-21T20:10:53.246Z backlog → active (system)
- 2026-12-24T04:57:28.129Z active → verifying (system)
- 2026-12-24T04:57:30.762Z verifying → done (system)

