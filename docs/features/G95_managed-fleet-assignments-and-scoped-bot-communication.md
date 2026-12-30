---
schema_version: 1
id: "G95"
name: "Managed fleet assignments and scoped bot communication"
status: done
priority: P2
tags: []
created_at: "2026-12-29T20:11:15.712Z"
updated_at: "2026-12-30T06:11:32.072Z"
---

# G95: Managed fleet assignments and scoped bot communication

## Goal

Operators can delegate a project-linked or independent assignment to a managed member, resume it safely and inspect correlated results through the same authorized A2A and MCP records.

## Scope

**In scope**

- Publish the shared contracts first. Use fixtures for bot-workspace C3 and Superskill G6 until live pilots are approved. Neither downstream release blocks the core contracts.

- Reuse G92 bound workers, G82 A2A threads and G84 operation checks. Preserve legacy `sp_*` clients. Cover all ten `bot_*` tools, operator visibility, generic membership, attempts and authorization. Coordinate with BW-OPS-001 through BW-OPS-007 on provider fixtures and SS-MCP-004 on discovery.
- Design and evidence in `docs/plans/2026-12-29-universal-agent-fleet.md`.
- SP-FLEET-001 (P0, first) — Map current identity, policy and storage paths. Reconcile a mixed roster twice with no second diff, preserve unrelated members and reject stale revisions. See R1, R2.
- SP-FLEET-002 (P0, after 001) — Link operational assignments to threads, parents and optional WBS. Three child results leave parent verification unchanged. See R3.
- SP-FLEET-003 (P0, after 001) — Enforce sender, destination, operation, delegation depth, project and artifact restrictions on both protocols. Deny cross-member reads and spoofed actors. See R4, R5.
- SP-FLEET-004 (P0, after 002–003) — Publish the ten tools and exercise discovery, send, claim, progress and settlement against the same A2A records. See R6, R7.
- SP-FLEET-005 (P0, after 002) — Persist remote correlation, waits, cancellation and recovery. Restart before and after external acknowledgment without duplicating work. See R8, R9.
- SP-FLEET-006 (P0, with 004–005) — Validate artifact publication, bounded reads, expiry and revocation with a workspace storage fixture. See R10.
- SP-FLEET-007 (P1, after 005) — Rank eligible deployments using fresh observations. Explain pinned, unknown, busy and denied cases. See R11.
- SP-FLEET-008 (P1, after 002–006) — Provide linked operator views. Verify filters, visibility, keyboard access and independent corpus gates. See R12.

**Out of scope**

- Vendor credentials and provider-specific adapters, organizational policy and connector configuration distribution.

## Acceptance Criteria

```gherkin
Feature: Managed fleet assignments and scoped bot communication

  @core
  Scenario: R1 — Reconcile a mixed roster without taking ownership of other members
    # covers: I1
    Given a project with a manually registered reviewer and a managed source proposing two chief deployments
    When the operator applies the same authorized roster twice
    Then the second plan has no changes and the reviewer and project-qualified IDs are unchanged

  @core
  Scenario: R2 — Reject a stale plan and drain a removed deployment
    # covers: I1
    Given a managed member has an active claim and the registry revision has advanced
    When a stale retirement plan is applied and then a fresh removal is requested
    Then Spur rejects the stale write and drains the member while preserving history and the active attempt

  @core
  Scenario: R3 — Keep operational work distinct from project completion
    # covers: I2
    Given three requests linked to one WBS and one standalone notification
    When all three turns return evidence and the operator opens their context
    Then one thread shows the notification without a fourth assignment and the WBS still requires its original verification

  @core
  Scenario: R4 — Reject forged identities and unauthorized destinations
    # covers: I3
    Given two isolated projects and a caller allowed to contact only its own chief
    When the caller attempts impersonation, cross-project reads or a forbidden free-text or typed request over MCP and A2A
    Then every denied request creates no assignment and discloses no hidden member data

  @core
  Scenario: R5 — Enforce delegation and approval constraints
    # covers: I3
    Given a chain at its depth limit with an ancestor and a write-fenced operation
    When a worker attempts a cycle, another hop or an unapproved write
    Then Spur denies each attempt and records the actor and reason without storing credentials

  @core
  Scenario: R6 — Share one authorized request across MCP and A2A
    # covers: I4
    Given a scoped operator and a worker bound to one member
    When they use bot_list, bot_agent_send, bot_inbox_list, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_get
    Then A2A shows the same context and evidence, listing never claims work and identical replay returns one receipt

  @core
  Scenario: R7 — Preserve compatibility and detect conflicting mutations
    # covers: I4
    Given a claimed assignment and clients using existing sp_worker tools
    When the owner calls bot_task_fail and another caller reuses the mutation ID with different content
    Then the original failure remains visible through legacy reads and the conflicting mutation is refused

  @core
  Scenario: R8 — Recover an uncertain external submission without a duplicate
    # covers: I5
    Given a persisted submission intent with no confirmed provider ID
    When the coordinator restarts after a lost response and its lease expires
    Then the operator sees an unknown outcome, no second dispatch and any late result is quarantined

  @core
  Scenario: R9 — Resume authorized input and track cancellation
    # covers: I5
    Given a remote execution waiting for approval with an external ID
    When an authorized decision resumes it under a new ID and cancellation is requested
    Then both IDs remain correlated and pending cancellation changes to cancelled only on confirmation

  @core
  Scenario: R10 — Validate task-bound artifact exchange
    # covers: I6
    Given an authorized producer and recipient with a bounded artifact
    When they call bot_artifact_put and bot_artifact_get and then test a wrong digest, expired reference and revoked access
    Then only the authorized intact transfer succeeds and the task records its opaque reference

  @core
  Scenario: R11 — Select eligible deployments deterministically
    # covers: I7
    Given two deployments with fresh, stale or missing capacity observations
    When a caller requests a logical target and then pins a busy member
    Then the eligible choice and reason are stable on replay, unknown usage stays unknown and the pinned target is never silently replaced

  @core
  Scenario: R12 — Inspect linked work from the operator view
    # covers: I8
    Given a project with a blocked child, a failed attempt and a hidden member
    When an operator filters by parent, deployment and state and navigates the result using the keyboard
    Then the view exposes authorized evidence, approval state and observation age while preserving project metrics and hiding unauthorized data
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1749 | Project inbox assignments onto threads and optional project work | done |
| 1750 | Enforce sender and delegation restrictions on both protocols | done |
| 1754 | Rank eligible deployments with fresh capacity observations | done |
| 1755 | Inspect managed work and approval state in the fleet UI | done |
| 1752 | Recover external submissions and suspended remote attempts | done |
| 1748 | Reconcile source-owned managed deployments in the fleet | done |
| 1751 | Expose scoped bot messaging and task operations over MCP | done |
| 1753 | Authorize bounded artifact publication and retrieval | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-29T21:54:20.314Z moved N → G95 (system)
- 2026-12-30T01:03:24.959Z backlog → active (system)
- 2026-12-30T05:19:45.642Z active → verifying (system)
- 2026-12-30T06:11:32.072Z verifying → done (system)

