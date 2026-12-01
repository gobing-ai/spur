---
schema_version: 1
id: "D93"
name: "Async external jobs: durable job.await workflow action and downstream job contract"
status: done
priority: P2
tags: []
created_at: "2026-11-29T00:47:36.749Z"
updated_at: "2026-12-01T06:02:07.011Z"
---

# D93: Async external jobs: durable job.await workflow action and downstream job contract

## Goal

Make long-running external generation jobs (image, audio, video renders on remote providers) a first-class, durable workflow step. A run that submits an external job must survive a crash, kill or restart by re-polling the recorded job instead of re-submitting (no double billing); cancelling the run must reach the remote job; and operators must see what a run is waiting on — provider, job id, progress, elapsed — from the CLI and the Board. Downstream projects adopt this by exposing a small submit/status/cancel contract instead of hand-rolling poll loops per provider.

## Scope

**In scope**

- A versioned downstream job contract: `submit` (idempotent by key) → `{jobId}`, `status <jobId>` → `{state, progress?, outputs?, error?}`, `cancel <jobId>`, all JSON on stdout.
- A new built-in workflow action `job.await` that submits, durably records the job id on the run before waiting, polls with interval/backoff and a deadline, and binds outputs to run vars.
- Recovery: an interrupted run resumed with `spur workflow continue` (sync or `--async`) re-polls the recorded job; it never re-submits.
- Cancel propagation: `spur workflow cancel` on a run waiting on an external job invokes the job's `cancel` verb and reports its outcome.
- Visibility: the waiting state (provider, jobId, state, progress, elapsed) in `workflow progress` / `trace` JSON and in the Board Observability views, readable by downstream Board modules through the server API.
- Design review for the public surface (new action type, workflow schema, run-metadata shape) and updates to the owning design satellite.

**Out of scope**

- Daemon-driven polling that releases the worker process (follow-up D94).
- Cross-process resource admission / concurrency limits (follow-up D95).
- Migrating knowledge-kit providers to the contract (separate knowledge-kit feature).
- Webhook-driven completion.
- Colab session detach (unverified `google-colab-cli` capability).

## Acceptance Criteria

```gherkin
Feature: Async external jobs — durable job.await workflow action and downstream job contract

  @core
  Scenario: R1 — The downstream job contract is a versioned JSON schema for submit, status and cancel
    # covers: I1
    Given the job contract schema exported from packages/contracts
    When a submit result {"jobId":"j-1"} and a status result {"state":"running","progress":0.4} are validated
    Then both validate, a status with state "done" is rejected with the field path, and terminal states are exactly "succeeded" and "failed"

  @core
  Scenario: R2 — job.await submits once and records the job id on the run before polling
    # covers: I2
    Given a workflow node with a job.await action whose submit command prints {"jobId":"j-1"}
    When the run executes that node
    Then the run metadata holds the external job record (jobId "j-1", provider, submittedAt) before the first status call, and the submit command ran exactly once

  @core
  Scenario: R3 — A succeeded job binds its outputs to run vars and the run advances
    # covers: I3
    Given a status command that returns "running" twice then {"state":"succeeded","outputs":{"path":"out.mp4"}}
    When job.await polls with interval 10ms
    Then the action succeeds, the declared output var equals "out.mp4", and the run transitions past the node

  @core
  Scenario: R4 — Polling backs off between attempts up to a cap
    # covers: I3
    Given job.await with intervalMs 100, backoff factor 2 and maxIntervalMs 400
    When the job stays "running" for five polls
    Then the recorded delays between status calls are 100, 200, 400, 400 milliseconds

  @core
  Scenario: R5 — A failed job or an expired deadline fails the action with the downstream reason
    # covers: I3
    Given one job whose status returns {"state":"failed","error":"quota exceeded"} and another that stays "running" past deadlineMs 50
    When job.await runs each
    Then the first action fails naming "quota exceeded", the second fails naming the deadline, and neither re-submits

  @core
  Scenario: R6 — An interrupted run resumed with workflow continue re-polls and never re-submits
    # covers: I2, I4
    Given a run killed while job.await was polling a recorded job "j-1"
    When the operator runs `spur workflow continue <run-id>` and later `spur workflow continue <run-id> --async`
    Then status is called for "j-1", the submit command count stays at 1, and the run completes on the job's terminal state

  @core
  Scenario: R7 — A run started with --async polls in its detached worker without a daemon
    # covers: I4
    Given no `spur self serve` daemon is running
    When `spur workflow run <file> --async` reaches a job.await node
    Then the detached worker polls to the terminal state and the run finishes without any other process

  @core
  Scenario: R8 — Cancelling a run that waits on an external job invokes the job's cancel verb
    # covers: I5
    Given a run paused or polling on recorded job "j-1"
    When the operator runs `spur workflow cancel <run-id> --json`
    Then the cancel command receives "j-1", the JSON reports the downstream cancel outcome, and the run ends failed with reason cancelled

  @edge
  Scenario: R9 — A failing downstream cancel still cancels the run and reports the failure
    # covers: I5
    Given a cancel command that exits non-zero with stderr "unknown job"
    When the operator cancels the run
    Then the run still ends cancelled and the JSON names the cancel failure with "unknown job"

  @core
  Scenario: R10 — workflow progress and trace expose the waiting external job
    # covers: I6
    Given a run polling job "j-1" whose last status reported progress 0.4
    When the operator runs `spur workflow progress <run-id> --json`
    Then the output carries a waiting-external entry with provider, jobId "j-1", state "running", progress 0.4 and elapsedMs, and `workflow trace` shows the same record

  @core
  Scenario: R11 — The Board Observability view lists runs waiting on external jobs with a cancel affordance
    # covers: I7
    Given a run waiting on external job "j-1"
    When the Board Observability view loads
    Then the run appears with provider, job id, progress and elapsed time, and its cancel control cancels the run through the server API

  @core
  Scenario: R12 — Downstream Board modules read waiting external jobs from the server API
    # covers: I7
    Given a run waiting on external job "j-1"
    When a client requests the server's external-jobs read endpoint
    Then the response lists the run id, node, provider, jobId, state, progress and elapsedMs in the documented contract shape

  @core
  Scenario: R13 — The job.await surface is documented in its owning design satellite before release
    # covers: I8
    Given the new job.await action, its workflow schema options and the run-metadata record
    When the feature reaches review
    Then a docs/design satellite documents the action options, the downstream contract, recovery and cancel semantics, and docs/04_DESIGN.md indexes it
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1480 | External jobs server read endpoint and Board Observability view | done |
| 1478 | job.await action, spur.job/v1 contract and durable external-job record | done |
| 1479 | External job cancel propagation and progress/trace projection | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-11-29T01:38:43.062Z backlog → active (system)
- 2026-12-01T03:27:01.035Z active → verifying (system)
- 2026-12-01T06:02:07.011Z verifying → done (system)

