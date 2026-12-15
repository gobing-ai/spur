---
schema_version: 1
id: "G761"
name: "Fleet dispatch readiness: capability preflight and A2A writer identity"
status: done
priority: P2
tags: []
created_at: "2026-12-14T05:27:36.057Z"
updated_at: "2026-12-15T06:24:06.448Z"
---

# G761: Fleet dispatch readiness: capability preflight and A2A writer identity

## Goal

Make fleet dispatch refuse work it cannot run *before* enqueue, and keep a project-addressed A2A turn's identity and branch evidence intact.

The Integrations pilot (docs/reports/2026-12-13-fleet-orchestration-readiness.md) delivered two dispatch defects the pipeline could only see as member-side failures: a detached worker launched with malformed workflow variables and died unregistered, and a live pipeline accepted a coder request before discovering its executor lacked the stage's declared capability. The remote-writer pilot then showed the same class of loss on the A2A path — a local fleet alias shadowed the configured peer identity, a completed project-addressed turn dropped its remote branch from the parent trace, and a Card could advertise write fencing with no lane behind it.

## Scope

- In:
  - Validate the string-valued workflow variable map before the synchronous and detached `spur workflow run` paths diverge, so an invalid override reports its type error before any worker spawns or run plan is written.
  - Screen a fresh local fleet candidate against the stage's declared capability axes before enqueue, report the unmet axes when no local candidate qualifies, and keep the receiver-side check and accepted delivery identities (`packages/app/src/workflow/fleet-dispatch.ts`).
  - Project the configured remote member ID (not the local fleet alias) onto a project-addressed A2A task, and keep the local ID for local members.
  - Preserve a completed project-addressed turn's remote branch in the parent workflow trace and attribution receipt.
  - Advertise write fencing on an A2A Card only for a local member with a registered lane, and refuse lane-mode work before model invocation when the lane is missing.
  - Map a member's executor routing evidence back to the parent stage name so an independent P1 reviewer can enforce executor independence, and prove the handoff with two executor profiles in the Integrations fixture.
- Out:
  - Changing stage order, the task-pipeline FSM, or the routing ladder vocabulary.
  - Automatic remote integration and trusted peer-to-Git-remote binding (task 1579).
  - Replacing the inbox as the durable task store or routing same-machine local members over HTTP.
  - New CLI nouns or verbs, new config keys, and any change to the A2A wire format.

## Acceptance Criteria

```gherkin
Feature: Fleet dispatch readiness: capability preflight and A2A writer identity

  @core
  Scenario: R1 — Invalid detached workflow variables report the type error before spawning
    Given a detached `spur workflow run` whose CLI variable override has an invalid type
    When the run is launched
    Then the command reports the variable type error before a worker spawns or a run plan is written
    And no unconfirmed registration is reported

  @core
  Scenario: R2 — Unattested local candidates receive no request and an attested candidate can complete
    Given a workflow stage declaring a required capability axis
    And a fresh local fleet candidate whose executor attestation does not record that axis
    When the stage is dispatched
    Then no delivery is enqueued to the unattested candidate
    And an attested candidate receives the request, passes the receiver-side check and completes the stage

  @core
  Scenario: R3 — The Integrations fixture completes an MCP-initiated fleet handoff to an independent reviewer
    Given the Integrations browser fixture with two supervised members and a stage requiring a declared capability
    When an MCP call starts the task pipeline with fleet execution
    Then the coder member's receipt is projected under the parent stage so a fresh reviewer with a distinct executor profile can dispatch
    And the reviewer accepts the artifact and the fixture records the handoff

  @core
  Scenario: R4 — A renamed local alias sends the configured peer member ID
    Given a project-addressed fleet member whose local alias differs from its configured peer member ID
    When an A2A task is projected for that member
    Then the task carries the configured peer member ID
    And a local member's task keeps its local member ID

  @core
  Scenario: R5 — A completed project-addressed turn preserves its remote branch in the parent trace
    Given a completed project-addressed workflow dispatch that produced a branch
    When the parent trace and receipt are inspected
    Then the remote branch is present in the same result field that carries literal Card URLs

  @core
  Scenario: R6 — A lane-mode receiver never invokes a writer in the base when its fence is missing
    Given a member Card whose write fence is advertised
    And the member's linked writer lane is removed before the drain
    When a lane-mode A2A request is claimed
    Then the receiver refuses before model invocation
    And neither the base nor the other working tree is mutated
    And an unlinked member's Card never advertises write fencing

  @core
  Scenario: R7 — A real remote writer result can be reviewed and landed at its exact fetched SHA without repeating the accepted write
    Given two isolated Spur installations and a configured remote writer
    When the sender dispatches project-addressed work and the writer commits on a remote lane
    Then an independent reviewer reviews the fetched commit
    And the sender fast-forwards exactly that SHA
    And a sender restart recovers the completed turn without a second dispatch
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1575 | Preflight fleet stage capabilities and detached workflow variables before dispatch | done |
| 1576 | Preserve project-addressed A2A writer identity and branch receipts | done |
<!-- END AUTO-GENERATED -->

## Notes

- Created 2026-12-14 to own the fleet dispatch-readiness follow-ups from the Integrations pilot
  (docs/reports/2026-12-13-fleet-orchestration-readiness.md): tasks 1575 (capability preflight and
  detached workflow variables) and 1576 (project-addressed A2A writer identity and branch receipts).
  Parent G76 owns the shipped lanes/integration queue; this feature owns the preflight and identity
  defects found after it closed.
- Verification pending: `spur feature check G761 --verify` records the receipt the `verifying → done`
  edge requires. Both linked tasks are done and their verdicts PASS.

## History

- 2026-12-14T05:29:02.901Z backlog → active (system)
- 2026-12-15T06:24:05.396Z active → verifying (system)
- 2026-12-15T06:24:06.448Z verifying → done (system)

