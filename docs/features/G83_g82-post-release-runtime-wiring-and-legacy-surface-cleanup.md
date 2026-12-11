---
schema_version: 1
id: "G83"
name: "G82 Post-Release Runtime Wiring and Legacy Surface Cleanup"
status: done
priority: P2
tags: []
created_at: "2026-12-07T19:41:54.487Z"
updated_at: "2026-12-11T00:12:13.769Z"
---

# G83: G82 Post-Release Runtime Wiring and Legacy Surface Cleanup

## Goal

Close all 10 post-release runtime wiring gaps and legacy surface residue findings (F1–F10) identified in the `spur 0.4.57` (`G82`) audit: retain explicitly injected `WarmSessionPool` + `warmIdleTtlMs` while ordinary CLI loops use CLI/resume (task1558), and retain `autoSynthesizeFromDoctor` in production, wire final-task `feature-lifecycle` auto-trigger, consume `readStageHandoff` in downstream `task-pipeline` stages, tighten `sp_workflow_continue` MCP schema validation, finish Board `a2a.*` migration + fix `A2aSequence` empty-state hint, remove `a2a-cli` from `self-install.ts`, and clean residual `spur message` / `sp_message_*` docs and E2E labels.

## Scope

### In Scope
- F1/F2: Ordinary CLI loops use CLI/resume without constructing a warm pool (task1558). Retain the explicit injected `WarmSessionPool` seam, configured idle TTL and caller-owned sweep/shutdown lifecycle, accepted TTL schema and exports; retain `autoSynthesizeFromDoctor` in `FleetService`.
- F3/F4/F8: Wire final-task `feature-lifecycle` (`active → verifying → done`) auto-trigger in `FleetIntegrationQueue` / `StrategyRuntime`, consume `readStageHandoff` in downstream `agent.run` / `task-pipeline` stages, and enforce `additionalProperties: false` + strict `receipt` validation in `sp_workflow_continue`.
- F5/F6/F7/F9/F10: Complete Board UI migration off `api.inbox.*` (`InboxView`, `MemberDetail`, `useIntegrations`, `A2aSequence`) onto `a2a.*`, fix `A2aSequence.tsx:1070` retired `spur message send` hint, remove `a2a-cli` from `self-install.ts`, and clean stale `spur message` / `sp_message_*` refs in `AGENTS.md`, `plugins/sp/README.md`, `plugins/sp/skills/spur-cli/references/agent.md`, and `scripts/commands/fleet-e2e.ts`.

### Out of Scope
- Changing Layer-1 file-based Feature/Task storage or re-introducing `spur message` CLI verbs.
- Destructive SQLite schema changes to `inbox_messages` (remains private behind `A2aTaskService`).

### Task1558 performance boundary

2026-12-09 owner-approved task1558 shipping scope: Robin explicitly selected "Retire shipping promise (Recommended)" after disclosure of all13 code gates PASS and the retained native ratio0.632/overhead17.01% misses. Baseline-first correctness and compatibility may ship with an honestly unqualified performance result. Only the hard task-shipping performance promise is retired; all frozen benchmark thresholds, validators, nonzero failures, negative Claude receipts and warm-qualification fences remain unchanged. No performance PASS or universal speed claim follows.

## Acceptance Criteria

```gherkin
Feature: G82 Post-Release Runtime Wiring and Legacy Surface Cleanup

  @core
  Scenario: R1 — WarmSessionPool with warmIdleTtlMs and autoSynthesizeFromDoctor are wired in production
    Given a Spur project with an explicitly injected WarmSessionPool, agent.fleet.warmIdleTtlMs configured, and optional autoSynthesizeFromDoctor enabled
    When the injected pool runs turns and sits idle past warmIdleTtlMs, an ordinary CLI loop starts, or FleetService resolves an empty members list
    Then the injected caller owns the configured pool, sweeps idle sessions without interrupting active turns, and closes its sessions on shutdown
    And ordinary CLI loops create no pool, sweeper or openTurnSession attempt; the retained TTL field does not enable one
    And FleetService synthesizes default local members from healthy doctor executors when autoSynthesizeFromDoctor is true

  @core
  Scenario: R2 — Final-task feature-lifecycle auto-trigger, downstream stage handoff reads, and strict sp_workflow_continue schema are wired
    Given a feature whose final task lands in FleetIntegrationQueue and a task-pipeline stage following a settled predecessor stage
    When the final task integrates, the downstream stage prepares its work item, or an MCP client calls sp_workflow_continue with an invalid receipt
    Then FleetIntegrationQueue invokes the feature-lifecycle completion hook when all feature tasks are integrated
    And AgentRunActionRunner reads predecessor stage handoff artifacts via readStageHandoff into downstream workItem inputs
    And sp_workflow_continue rejects invalid receipt objects or extra properties before writing to disk

  @core
  Scenario: R3 — Board UI finishes a2a migration, self-install drops a2a-cli, and stale spur message residue is removed
    Given the Board Projects and Integrations views, self-install.ts, AGENTS.md, plugin docs, and fleet-e2e.ts
    When G83 surface cleanup lands and typecheck, lint, and tests run
    Then Board views use a2a.* procedures instead of api.inbox.* and A2aSequence no longer recommends spur message send
    And self-install.ts no longer installs the retired external a2a-cli binary
    And AGENTS.md, plugins/sp/README.md, agent.md, and fleet-e2e.ts contain no stale spur message or sp_message_* instructions
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1553 | Wire final-task feature-lifecycle trigger, downstream readStageHandoff inputs, and strict sp_workflow_continue schema | done |
| 1565 | Drive daily idea delivery through tiered handoffs and integrated verification | done |
| 1555 | Close remaining G82/G83 post-release runtime and orchestration findings | done |
| 1558 | Simplify agent execution with CLI-first dispatch and optional warm adapters | done |
| 1554 | Finish Board a2a migration, drop a2a-cli from self-install, and clean stale spur message residue | done |
| 1552 | Wire WarmSessionPool with warmIdleTtlMs in agent loop and autoSynthesizeFromDoctor in FleetService | done |
<!-- END AUTO-GENERATED -->

## Notes

Task1558 supersedes the original automatic CLI pool composition in F1/F2 and R1 with its accepted baseline-first design: ordinary CLI/resume plus explicitly injected optional warm execution. This aligns feature wording with the implementation and preserves TTL/export compatibility, injected-pool fencing and doctor synthesis. Task1558 performance thresholds and all retained negative measurements remain unchanged.

2026-12-09 owner-approved task1558 shipping scope: Robin explicitly selected "Retire shipping promise (Recommended)" after disclosure of all13 code gates PASS and the retained native ratio0.632/overhead17.01% misses. Baseline-first correctness and compatibility may ship with an honestly unqualified performance result. Only the hard task-shipping performance promise is retired; all frozen benchmark thresholds, validators, nonzero failures, negative Claude receipts and warm-qualification fences remain unchanged. No performance PASS or universal speed claim follows.

## History

- 2026-12-07T19:51:36.294Z backlog → active (system)
- 2026-12-07T20:42:11.368Z active → verifying (system)
- 2026-12-07T23:14:37.565Z verifying → done (system)
- 2026-12-08T02:12:19.922Z done → active (system)
- 2026-12-11T00:12:09.995Z active → verifying (system)
- 2026-12-11T00:12:13.769Z verifying → done (system)

