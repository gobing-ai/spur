---
schema_version: 1
id: "G84"
name: "SpurOp: typed fleet operations over A2A for task- and feature-driven execution"
status: verifying
priority: P2
tags: []
created_at: "2026-12-14T06:43:01.050Z"
updated_at: "2026-12-14T08:35:28.153Z"
---

# G84: SpurOp: typed fleet operations over A2A for task- and feature-driven execution

## Goal

Make task- and feature-driven work run on any Spur instance, local or on another machine, through one typed operation primitive over the existing A2A task service instead of free-text prompts.

Today GTD hands a member a prose `/sp:dev-run` line with lane instructions in English, and stage dispatch names a local sidecar file path that a remote peer cannot read. A sender cannot pin one action to one instance or know whether that instance accepts it before sending. SpurOp (`{v, to?, type, id, action, payload?}`) closes these gaps. It reuses the `/sp:dev-*` slash commands as the execution contract, the corpus as the definition of done, and the A2A message id and task state as identity and status. Each receiving instance carries an `accepts` allowlist that decides which actions it takes.

## Scope

- In:
  - The SpurOp envelope as an A2A data part (`application/vnd.spur.op+json`) with a human text part; the A2A `messageId` stays the idempotency key and the A2A task state stays the status. No `project` field: the A2A route is the address.
  - A closed action registry mapping `(type, action)` to an existing `/sp:dev-*` slash command, with a mutation class (code / corpus / none) and a corpus done condition per row. An unknown pair or invalid payload is refused before enqueue, and adding a row requires operator consent.
  - Done is read from the corpus (task status, verdict PASS, `spur task check`, `spur feature check`). An A2A terminal state means only that the turn ended.
  - `to` pins a local member id or fleet peer alias. A pinned op that is refused fails and never reroutes. Peers on other machines reuse the existing member `a2a:` Agent Card field.
  - A member `accepts` glob allowlist, advertised as Agent Card skills and enforced by the receiver. Remote peers are limited to non-mutating actions until task 1579.
  - Migrate GTD whole-task dispatch and the stage fleet-work-item sidecar path onto SpurOp.
  - Readiness-report follow-ups: fleet as the default delegated `agent.run` surface when `agent.fleet.enabled` (staged per project), the pipeline run as an async A2A task with a durable handle, fresh reviewer eligibility before lane claim, precheck rerun safety, and documenting the A2A/MCP auth posture.
- Out:
  - Replacing the task-pipeline state machine with A2A, adding a new A2A task table, or adopting an external A2A SDK.
  - Remote write landing and peer-to-Git-remote binding (task 1579).
  - Capability preflight before enqueue (already shipped in G761 task 1575).
  - Editing operator config or secrets; auth posture is documented only.

## Acceptance Criteria

```gherkin
Feature: SpurOp: typed fleet operations over A2A for task- and feature-driven execution

  @core
  Scenario: R1 — A SpurOp travels as a typed A2A data part beside a readable text part
    # covers: I1
    Given a sender dispatching task 1579 with action run to a fleet member
    When the A2A message is built
    Then it carries one data part with media type application/vnd.spur.op+json holding v, type, id and action
    And it carries a text part summarising the operation for agents that do not read the data part
    And the body holds no project, request id or status field, because the A2A message id and task state already carry them

  @core
  Scenario: R2 — An unregistered action or an invalid payload is refused before enqueue
    # covers: I2
    Given an action registry whose rows map task.run, task.refine, task.verify, task.review and feature.refine to their slash commands
    When a sender submits type task with action deploy, or task.run with a payload flag the row does not declare
    Then the send is refused with a reason naming the pair or the field
    And no inbox row or coordination run is written

  @core
  Scenario: R3 — A registered SpurOp renders to its row's slash command on the receiving member
    # covers: I2
    Given a member receiving a task.run SpurOp for task 1579 with payload flag continue
    When the member starts the turn
    Then the agent turn input is the row's rendering, /sp:dev-run 1579 --auto --continue
    And the receipt names the registry row that produced it

  @core
  Scenario: R4 — Done is read from the corpus, not from the turn ending
    # covers: I3
    Given a task.run SpurOp whose member turn reached the A2A completed state
    And the task's corpus status is still wip with no PASS verdict
    When the sender evaluates the row's done condition
    Then the operation is reported as turn-finished-not-done
    And it is reported done only once spur task show reports the task done with a PASS verdict

  @core
  Scenario: R5 — A pinned target that refuses fails without rerouting
    # covers: I4
    Given a SpurOp with to set to peer alias mini-coder
    And mini-coder refuses the action
    When the dispatch completes
    Then the operation fails naming mini-coder and its refusal reason
    And no other member receives the operation

  @core
  Scenario: R6 — An untargeted SpurOp resolves through roles, capabilities and accepts
    # covers: I4, I6
    Given a SpurOp with no to field for action task.review
    And two reviewer members, only one of which accepts task.review
    When the dispatch resolves a member
    Then the member that accepts task.review receives it
    And the resolution explains why the other member was skipped

  @core
  Scenario: R7 — A peer on another machine is addressed through its existing a2a card field
    # covers: I5
    Given a fleet member entry with id mini-coder, an a2a Agent Card URL on another host and authEnv
    When a SpurOp is sent with to set to mini-coder
    Then the request goes to that card URL with the bearer credential from authEnv
    And no new address field is added to the fleet member schema

  @core
  Scenario: R8 — A receiver enforces its accepts allowlist and advertises it on its Agent Card
    # covers: I6
    Given a member declaring accepts with the pattern task.*
    When its Agent Card is fetched and a feature.refine SpurOp arrives
    Then the card lists the accepted actions as skills
    And the receiver refuses feature.refine before invoking any agent

  @core
  Scenario: R9 — A remote peer refuses a mutating action until remote write landing exists
    # covers: I6
    Given a SpurOp for task.run, whose registry row is code-mutating, addressed to a remote peer
    When the peer receives it
    Then the peer refuses it as a mutating action not allowed remotely
    And a non-mutating task.verify to the same peer is accepted

  @core
  Scenario: R10 — GTD dispatches a task as a task.run SpurOp with lane variables in the payload
    # covers: I7
    Given a GTD tick that admits task 1579 to a write lane
    When it dispatches to the coder member
    Then the message carries a task.run SpurOp with payload var deferFeatureSync set to true
    And the lane instruction no longer appears only as prose in the text part

  @core
  Scenario: R11 — Stage dispatch carries its work item inside the SpurOp payload
    # covers: I8
    Given a task-pipeline stage dispatched to a fleet member
    When the member reads the request
    Then the stage work item options and vars arrive in the SpurOp payload
    And the member needs no sidecar file path to run the stage

  @core
  Scenario: R12 — A fleet-enabled project delegates agent.run stages to the fleet by default
    # covers: I9
    Given a project with agent.fleet.enabled true and no executor run var
    When task-pipeline reaches an agent.run stage
    Then the stage is dispatched to a fleet member through the A2A task service
    And a project without a fleet keeps the subprocess surface, and executor=host keeps the host surface

  @core
  Scenario: R13 — Starting a pipeline returns a durable handle before the run finishes
    # covers: I10
    Given an MCP client starting task-pipeline for a task on the orchestrator member
    When the start request is accepted
    Then the client receives an A2A task id and workflow run id immediately
    And it can observe the run through task get and workflow trace after disconnecting

  @core
  Scenario: R14 — A write lane is not claimed when no eligible fresh reviewer exists
    # covers: I11
    Given a P1 task whose only reviewer member runs in resume session mode with the coder's executor profile
    When GTD considers admitting the task to a write lane
    Then the task is held with a reason naming the missing fresh distinct-profile reviewer
    And no lane is opened and no slot is claimed

  @core
  Scenario: R15 — A worker killed during precheck resumes the same run without duplicate side effects
    # covers: I12
    Given a detached task-pipeline run whose worker is killed during precheck
    When the same run id is resumed
    Then precheck reruns from its declared idempotent checkpoint
    And each precheck side effect is recorded exactly once

  @core
  Scenario: R16 — The A2A and MCP auth posture is documented with the token-required setting
    # covers: I13
    Given the operator documentation for embedded protocol surfaces
    When an operator reads the A2A and MCP section
    Then it states that SPUR_A2A_TOKEN and SPUR_MCP_TOKEN should be set and allowUnauthenticated turned off
    And it states that with allowUnauthenticated on and no token, any local process can enqueue work
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1583 | Migrate GTD and stage dispatch to SpurOp | done |
| 1588 | Document the A2A and MCP token-required auth posture | done |
| 1585 | Durable pipeline handle on the orchestrator member | cancelled |
| 1587 | Make task-pipeline precheck safe to rerun after a worker crash | cancelled |
| 1584 | Fleet as the default agent.run surface for fleet-enabled projects | done |
| 1581 | SpurOp targeting: pinned to, accepts allowlist, card skills and remote mutation guard | done |
| 1582 | SpurOp done evaluation from corpus truth | done |
| 1586 | Hold lane admission when no fresh distinct-profile reviewer is eligible | done |
| 1580 | SpurOp envelope, action registry and receiver rendering | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-14T07:31:33.117Z backlog → active (system)
- 2026-12-14T08:35:28.153Z active → verifying (system)

