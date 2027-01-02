---
schema_version: 1
id: "G81"
name: "A2A Task as the single agent dispatch contract over the inbox"
status: done
priority: P2
tags: []
created_at: "2026-12-02T23:51:31.372Z"
updated_at: "2027-01-02T16:35:10.040Z"
---

# G81: A2A Task as the single agent dispatch contract over the inbox

## Goal

Make the A2A v1.0 Task the one contract Spur uses to send work to any agent member and read its result, local or remote. The inbox and `coordination_runs` remain the durable, idempotent task store. Spur's member runtime and coordination policy stay as they are. The older team/fleet member machinery that duplicates this contract layer is retired, so multi-agent orchestration has one tested path instead of four. Source: docs/plans/2026-12-02-capability-convergence-simplification.md §C2 (amends ADR-148; operator steer 2026-12-02).

## Scope

**In scope**
- One app-layer A2A task service (send / get / cancel / card) over InboxService and CoordinationRunDao. `apps/server` keeps only the HTTP binding, and local callers do not go through HTTP.
- One result vocabulary: A2A TaskState plus Spur metadata (outcome-unknown, not-started, remoteBranch, runId), keeping the ADR-126 A4 meanings. It replaces MemberDispatchResult, FleetReceiptStatus, A2aTurnResult and ReceiptExecutor.
- Member resolution by card: a local card goes to the task service, which a live member loop claims, or else an ephemeral one-task member loop that replaces the cold-subprocess rung. A remote card goes through the existing `a2a` client.
- The ephemeral member maps executor exit, timeout and partial work onto A2A states with no loss, at ≤10% cost over today's cold subprocess.
- Retire guests/attached occupants (G75) and the hidden `agent join|leave|wait|report` verbs. Discovery found 0 guest records.
- Fold AgentCoordinationService into InboxService/FleetService. No InboxDao import outside inbox-service.
- Delete the leftover worktree/batch prose. Sequential `dev-run --all` becomes the foreground loop with maxWriters=1.
- A real-agent A2A E2E receipt, in addition to the stub fixtures.
- ADR-148 amendment (consent A2A-1); subprocess → ephemeral member (consent C2); guest retirement (consent A2A-2). Correct the plan's false member-loop error premise.

**Out of scope**
- `spur decision` / C3: excluded until the ts-libs decision release.
- The member runtime (warm-turn drivers, member loop) and coordination policy (StrategyRuntime, lanes, integration queue, write fencing): kept.
- Replacing the inbox with A2A as the store (rejected by ADR-148).
- Public verb, MCP tool or config changes, apart from removing the hidden guest verbs.
- Follow-ups: CLI plumbing (A37), supervisor (K46), evolution freeze (I626), envelope/ADR ledger (F951), run-status mismatch (E73), builder exec (A95), cross-project/third-party members (A822), anatomy fold (E94).

## Acceptance Criteria

```gherkin
Feature: A2A Task as the single agent dispatch contract over the inbox

  @core
  Scenario: R1 — One app-layer A2A task service owns send, get, cancel and card
    # covers: I3, I11
    Given a project with one enabled local member and the A2A listener off
    When StrategyRuntime, agent.run, spur agent run and the sp_message tools dispatch to that member
    Then each call goes through the same packages/app A2A task service without an HTTP request
    And the apps/server a2a module only binds HTTP routes to that service with no inbox or run-row logic of its own
    And SendMessage writes exactly one keyed inbox request and GetTask reads the coordination_runs receipt

  @core
  Scenario: R2 — Every dispatch result uses one A2A task-state vocabulary
    # covers: I3, I4
    Given dispatches that complete, fail, are cancelled, time out after send, and are refused before send
    When their results are returned to the workflow engine and the CLI JSON output
    Then each result is an A2A TaskState with Spur metadata runId, outcome-unknown or not-started, and remoteBranch when present
    And outcome-unknown is never re-dispatched and not-started is the only state that may step to another member
    And MemberDispatchResult, FleetReceiptStatus, A2aTurnResult and ReceiptExecutor no longer exist outside the single mapping module

  @core
  Scenario: R3 — A member name resolves to a card and the card decides the route
    # covers: I3, I4
    Given a declared local member, a member declared with a remote Agent Card URL, and an unknown name
    When spur agent run --agent is called with each name
    Then the local member is served through the A2A task service and the remote member through the existing a2a client
    And the unknown name keeps today's non-member --agent meaning
    And the warm, a2a and cold delivery branching is gone and the result only records which route served it

  @core
  Scenario: R4 — A local task with no live member runs on an ephemeral member loop
    # covers: I4, I5
    Given a local member with no live loop and an executor that succeeds, exits non-zero, or exceeds its step timeout
    When a task is sent to that member
    Then a one-task member loop claims it, runs the executor, settles the receipt and exits
    And a non-zero exit becomes failed with the exit code, a timeout becomes failed with reason timeout, and partial work is kept at its existing path
    And a loop killed mid-turn leaves the task outcome-unknown after its lease expires, never lost and never re-sent

  @core
  Scenario: R5 — The ephemeral member costs at most ten percent over the cold subprocess
    # covers: I8
    Given the fleet-e2e-turn-perf lane on the same machine and agent
    When the lane is run for today's cold subprocess path and for the ephemeral member path
    Then the ephemeral p50 is at most 1.10 times the cold p50 and the receipt is written under docs/reports
    And if the bound is exceeded the ephemeral route runs the subprocess executor as an adapter behind the same contract

  @core
  Scenario: R6 — Guests, attached occupants and the hidden guest verbs are removed
    # covers: I4, I7
    Given the codebase after this feature
    When spur agent --help, spur agent join and the fleet services are inspected
    Then fleet-guest-service and the guest paths of occupant-wait are deleted and no record is read from .spur/run/guests
    And spur agent join, leave, wait and report are no longer commands
    And an interactive session takes inbox work through sp_message_inbox and sp_message_reply

  @core
  Scenario: R7 — AgentCoordinationService is folded into the inbox and fleet services
    # covers: I12
    Given every former importer of AgentCoordinationService
    When the project is type-checked and the boundary rule runs
    Then messaging calls go through InboxService and spec listing and assignment through FleetService
    And agent-coordination-service.ts is deleted and InboxDao is imported only by inbox-service.ts
    And spur message verbs and sp_message tools keep their inputs and JSON outputs

  @core
  Scenario: R8 — Sequential batch runs use the foreground loop and the worktree prose is deleted
    # covers: I13
    Given dev-run --all with schedule sequential and with schedule parallel over a fixture batch
    When both batches run
    Then sequential runs the same foreground loop with maxWriters 1 and its wall time is at most 1.05 times the previous path
    And parallel keeps its 0.6 wall-time ratio target
    And execution-worktree.md and execution-worktree-landing.md are deleted and plugins/sp/skills contain no git worktree, rebase or merge instruction

  @core
  Scenario: R9 — A real installed agent completes an A2A round trip
    # covers: I6
    Given spur self serve with A2A enabled and a member backed by a real installed agent
    When an a2a client sends a read-only task, reads it until terminal, and cancels a second queued task
    Then the first task completes with the agent's answer as its artifact and the second ends cancelled
    And sending the first message id again returns the same task without a second run
    And a repeatable receipt with agent, version and timings is written under docs/reports

  @core
  Scenario: R10 — Same-message and crash cases keep the inbox guarantees
    # covers: I3, I5
    Given the A2A task service with a member loop that can be killed
    When a message id is sent twice, the loop is killed after enqueue before claim, and a write-shaped task targets a card without write fencing
    Then the duplicate send yields one task, the unclaimed task is claimed by the next live or ephemeral loop, and the write-shaped task is refused before enqueue

  @core
  Scenario: R11 — Decisions and evidence are recorded in the owning documents
    # covers: I1, I9, I10, I14
    Given the operator's consent answers for A2A-1, C2 and A2A-2
    When the feature reaches done
    Then ADR-148 carries an amendment making the A2A Task the single dispatch contract with the inbox as store, preserving its history
    And the convergence plan names this feature, its follow-ups and the corrected run-reliability evidence instead of the member-loop error premise
    And public verbs, MCP tools and config keys are unchanged apart from the removed guest verbs

  @edge
  Scenario: R12 — An unreachable remote card is reported as not started
    # covers: I3
    Given a member whose remote card URL refuses connections
    When a task is sent to it
    Then the result is not-started with the card URL and the connection error, and no inbox request or run row is left behind
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1768 | Stop active local Fleet member work when its parent workflow is cancelled | done |
| 1511 | Card-based member routing with an ephemeral one-task member loop | done |
| 1513 | Fold AgentCoordinationService into InboxService and FleetService | done |
| 1510 | A2aTaskService in packages/app with one task-state vocabulary | done |
| 1514 | Sequential batch on the foreground loop and delete worktree batch prose | done |
| 1515 | Real-agent A2A round trip and accept the ADR-148 amendment | done |
| 1512 | Retire guests, attached occupants and the hidden agent join/leave/wait/report verbs | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-03T00:03:49.476Z moved L → G81 (system)
- 2026-12-03T18:52:50.286Z backlog → active (system)
- 2026-12-11T00:12:47.023Z active → verifying (system)
- 2026-12-11T00:12:48.330Z verifying → done (system)
- 2027-01-02T15:56:30.763Z done → active (system)
- 2027-01-02T16:16:02.490Z active → verifying (system)
- 2027-01-02T16:35:10.040Z verifying → done (system)
