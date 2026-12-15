---
schema_version: 1
id: "I627"
name: "Improvement Review: evidence triage and approval routing"
status: done
priority: P2
tags: []
created_at: "2026-12-08T05:04:48.877Z"
updated_at: "2026-12-15T16:30:16.793Z"
---

# I627: Improvement Review: evidence triage and approval routing

## Goal

Turn validated history and other evidence reports into one durable Improvement Review that preserves stable finding decisions, waits for explicit operator approval, applies only bounded low-impact fixes, and routes remaining accepted work to one non-empty umbrella task. The review is reusable across daily history reports and other evidence producers without reviving unattended RSI mutation.

## Scope

### In

- A reusable `sp:improvement-review` skill and `/sp:dev-improvement-review` command for supplied evidence artifacts, with the daily history-anatomy report as the first producer.
- A durable coordinator workflow that validates report provenance, stable finding/action identities, proposal sidecars and ingestion gaps; records review receipts and per-action dispositions; preserves decisions across retries; rejects stale target hashes; and requires explicit operator approval for every action.
- Direct execution only for approved, bounded low-impact changes whose owning capability/document process and checks are known, including safe documentation or skill Markdown edits; consequential Markdown remains task-routed.
- One CLI-gated `meta` task for accepted complex or unresolved work, created only when at least one accepted item needs it; existing active tasks are linked instead of duplicated.
- Renaming the tracked daily schedule to `daily-improvement-review` while preserving the literal `history import` chain, timeout, exclusion behavior and one-job semantics.
- E2E evidence for report-only/no-findings behavior, malformed or absent sidecar handling, approval binding, stale-target rejection, direct-fix routing and non-empty task creation.

### Out

- Automatic source mutation, automatic measured-improvement activation, automatic RSI cycle execution, or approval inherited from `profile=auto` / DecisionMaker.
- A new public `spur` noun or verb; existing workflow, task, proposal-ingest, skill and command surfaces remain the transport.
- Changes to history-anatomy's report-only interpretation contract or a second history interpreter.
- Automatic application of code, workflow, security, schema, policy, runtime or other consequential changes.
- Creating blank tasks, per-finding tasks for this coordinator, or changing unrelated schedules, launch agents, external services or production state.

## Acceptance Criteria

```gherkin
Feature: Improvement Review: evidence triage and approval routing

  Scenario: A validated report becomes a review without mutation
    Given a report with stable findings and a matching source revision
    When the improvement review workflow runs
    Then it writes a durable review artifact and per-action approval records
    And it makes no source, task, proposal or measured-improvement mutation before explicit approval

  Scenario: A report with no actionable findings creates no task
    Given a validated report whose findings are informational, rejected, deferred, or already covered
    When the review is finalized
    Then it writes a complete no-action receipt
    And it creates no blank or placeholder task

  Scenario: Missing or malformed proposal data is visible
    Given a published report and an absent or malformed proposal sidecar
    When the review is built
    Then report findings remain visible
    And the review records an ingestion gap rather than treating the report as empty

  Scenario: Approval is explicit and identity-bound
    Given a proposed action with a finding key, evidence reference, source revision, target path and target hash
    When an operator approves or rejects that action
    Then the disposition is stored against that complete identity
    And workflow automation, a task-pipeline auto profile, or DecisionMaker state cannot supply the approval

  Scenario: Stale approved work is refused
    Given an approved action whose target bytes or source revision changed after approval
    When the review attempts to apply or route it
    Then it refuses the action with a stale-target result
    And preserves the original approval for re-review

  Scenario: Safe approved documentation work may be applied directly
    Given an explicitly approved bounded documentation or skill Markdown action with a known owner process
    When its declared checks pass
    Then the action is applied through that owner process and recorded as completed
    And no per-finding task is created

  Scenario: Complex approved work is grouped once
    Given one or more explicitly approved actions requiring implementation, investigation, or coordination
    When no existing active task owns them
    Then one CLI-created meta task contains all accepted actions and their stable finding keys
    And the task is never created when the accepted complex set is empty

  Scenario: Existing tasks prevent duplicate filing
    Given an approved action whose stable finding or target is already covered by an active task
    When the review is finalized
    Then it links that task in the receipt and creates no duplicate task

  Scenario: Daily scheduling preserves history exclusion and single flight
    Given the tracked daily schedule is renamed to `daily-improvement-review`
    When the scheduler loads it
    Then the command still contains the literal history import chain
    And the old and new job names are not both registered
    And history-refresh exclusion and the existing timeout remain effective
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1556 | Add reusable Improvement Review skill and command contract | done |
| 1557 | Run Improvement Review durably and connect the daily schedule | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-08T05:16:06.202Z backlog → active (system)
- 2026-12-08T07:31:29.344Z active → verifying (system)
- 2026-12-15T16:30:16.793Z verifying → done (system)

