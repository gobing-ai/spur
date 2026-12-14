---
schema_version: 1
id: "A372"
name: "CLI surface convergence phase 2: one verb per read model, hot hidden verb visibility, and spur-cli slimming"
status: backlog
priority: P2
tags: []
created_at: "2026-12-14T07:46:57.532Z"
updated_at: "2026-12-14T07:47:52.067Z"
---

# A372: CLI surface convergence phase 2: one verb per read model, hot hidden verb visibility, and spur-cli slimming

## Goal

Agents and operators meet a smaller, regular Spur command surface: one visible verb per read model, the verbs agents actually run are discoverable in help, and the `sp:spur-cli` skill carries only what MCP tool schemas cannot, with measurable conditions for when it can retire.

## Scope

- In scope: fold `workflow progress` into `workflow trace <run-id> --view progress`, and `workflow profile`/`workflow cost` into `workflow summary --by run|node|cost`; old names stay as hidden aliases with byte-identical `--json` for one release.
- In scope: `agent status` owns agent-spec listing and `agent list` keeps detected coding agents only (`sp_agent_status` unchanged); `history reset` moves under `self maintain` with a hidden alias.
- In scope: audit whether `history summary`, `history timeline` and `history report` share one computed artifact, and merge into `report --view` only if they do; record the result either way.
- In scope: a per-verb visibility decision, with consent, for the hidden verbs agents call most (`task record`, `task verdict`, `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-*`, `workflow persist-*`): reclassify as a visible agent-stage verb, or keep hidden with every skill caller citing it.
- In scope: slim the `sp:spur-cli` noun references to `sp_*` pointers plus the CLI fallback for MCP-covered operations; keep CLI-only verbs, authoring guides, the host work-item receipt contract and the machine-output contract; write the retirement preconditions into the skill; record the line delta.
- In scope: ADR-051 consent recorded per changed public-surface row; callers and docs follow each change in the same task (AGENTS.md, config/templates/AGENTS.md and its fixture, plugins/sp README/commands/skills/agents, docs/help, owning design satellites); correct the convergence plan's C1 step 2 and §2 usage row to the discovery facts.
- Out of scope: moving workflow-YAML calls to engine builtins (discovery found no YAML caller); deleting hidden verbs or C7 aliases (A371, C7-b); new MCP tools; retiring the skill; removing the raw JSON shape; C3 decision convergence; evolution/RSI and `projects signals` (consent item EV); the Claude Code adoption refresh (B92); the history timestamp gap (E21).
- Unchanged by design: `task resolve`/`task path`, `decision outcome`, `feature advance`, `feature handoff`, `builder pr-open`, `workflow eval`, `agent usage`; name-only "spur-cli" matches (npm package name, session mechanism label).

## Acceptance Criteria

```gherkin
Feature: CLI surface convergence phase 2

  @core
  Scenario: R1 — workflow progress survives as a trace view with a byte-identical hidden alias
    # covers: I3
    Given a completed workflow run with a recorded progress projection
    When the operator runs spur workflow trace <run-id> --view progress --json and spur workflow progress <run-id> --json
    Then both commands print byte-identical JSON and exit 0
    And spur workflow --help no longer lists progress while it still runs when invoked by name

  @core
  Scenario: R2 — workflow profile and cost fold into summary --by with byte-identical hidden aliases
    # covers: I4
    Given workflow runs with recorded node timings and cost
    When the operator runs spur workflow summary --by node --json and spur workflow summary --by cost --json
    Then their output is byte-identical to spur workflow profile --json and spur workflow cost --json for the same arguments
    And spur workflow --help lists summary but not profile or cost, which still run when invoked by name

  @core
  Scenario: R3 — agent status owns agent-spec listing and agent list keeps detected agents only
    # covers: I5
    Given a project with agent specs and installed coding agents
    When the operator runs spur agent status --json and spur agent list --json
    Then agent status reports the agent specs and agent list reports detected coding agents only
    And spur agent list --specs still returns the previous spec output for one release while hidden from help, and sp_agent_status output is unchanged

  @core
  Scenario: R4 — history reset moves under self maintain with a hidden alias
    # covers: I6
    Given a project history database
    When the operator runs the reset through spur self maintain and through spur history reset with the same flags
    Then both perform the same reset with the same confirmation guard and the same JSON result
    And spur history --help no longer lists reset

  @core
  Scenario: R5 — The history read-view merge is decided by a recorded audit
    # covers: I7
    Given the history summary, timeline and report commands
    When the audit compares the service and computed artifact each one reads
    Then the audit result and its evidence paths are recorded in the owning task before any code change
    And the three verbs merge into report --view only when the audit shows one shared artifact, otherwise all three stay visible and unchanged

  @core
  Scenario: R6 — Each hot hidden verb has a consented visibility decision and matching callers
    # covers: I2, I10
    Given the hidden verbs task record, task verdict, task run-link, task verifyall-aggregate, workflow commit-guard-* and workflow persist-*
    When the visibility decision is applied
    Then each verb has one recorded decision, reclassify as a visible agent-stage verb or stay hidden, with operator consent recorded under ADR-051
    And every plugins/sp file that tells an agent to run the verb uses its exact registered name and flags, checked by the cli-surface parity gate

  @core
  Scenario: R7 — Verbs kept on purpose stay visible and unchanged
    # covers: I9
    Given the verbs task resolve, task path, decision outcome, feature advance, feature handoff, builder pr-open, workflow eval and agent usage
    When the command-surface snapshot is compared before and after the feature
    Then each of these verbs is still visible with unchanged flags and JSON shape

  @core
  Scenario: R8 — Every changed public-surface row carries recorded consent
    # covers: I10
    Given the rows changed by R1 to R6
    When the feature is checked for completion
    Then each changed row names its operator consent record under ADR-051
    And a row without a consent record blocks the feature from done

  @core
  Scenario: R9 — spur-cli references point at sp_* tools for MCP-covered operations and keep CLI-only knowledge
    # covers: I12, I14
    Given the noun references under plugins/sp/skills/spur-cli/references
    When hand-written catalog prose for an operation an sp_* tool covers is replaced
    Then each such operation is described by its sp_* tool name plus the CLI fallback command
    And CLI-only verbs, authoring guides, the host work-item receipt contract and the machine-output contract remain, the parity tests pass, and the skill line delta is recorded in the feature evidence

  @core
  Scenario: R10 — spur-cli retirement preconditions are written and checkable
    # covers: I13
    Given the spur-cli skill after slimming
    When an agent reads its retirement section
    Then it lists MCP on by default or the CLI fallback rehomed, mcp-agent-interop proving MCP for every declared platform, authoring references rehomed, and parity tests plus scripts/commands/reference-inventory.ts repointed
    And each precondition names the command or file that proves it

  @core
  Scenario: R11 — Callers and docs follow each surface change in the same task
    # covers: I16
    Given a task that hides, renames or moves a verb
    When the task's diff is checked
    Then AGENTS.md, config/templates/AGENTS.md with its portable-contract fixture, plugins/sp README, commands, skills and agents, docs/help and the owning design satellite name only the surviving spelling
    And no plugins/sp or docs file outside archived plans names a removed visible spelling as the way to call it

  @core
  Scenario: R12 — Name-only spur-cli matches are left unchanged
    # covers: I17
    Given files that use spur-cli as the npm package name or as a session mechanism label
    When the feature's tasks are complete
    Then .gitignore, biome.json, publish.yml, bundled-config.ts, task-attribution.ts, task-session-dao.ts and spawn-cost-preload.ts have no changes from this feature

  @core
  Scenario: R13 — The convergence plan states the discovery facts
    # covers: I20
    Given docs/plans/2026-12-02-capability-convergence-simplification.md
    When the C1 step 2 and section 2 usage rows are read
    Then C1 step 2 records that no workflow YAML calls the hot hidden verbs and points at A372 for their visibility decision
    And the usage row states that its time window covers only sources with timestamps and links E21
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1594 | Move agent-spec listing to agent status and history reset under self maintain | todo |
| 1593 | Fold workflow progress, profile and cost into trace and summary flags with hidden aliases | todo |
| 1595 | Apply the visibility decision for hot hidden agent-stage verbs | todo |
| 1596 | Slim spur-cli references to sp_* pointers and write retirement preconditions | todo |
| 1592 | Record C7 consent, audit the history read views and correct the convergence plan | todo |
<!-- END AUTO-GENERATED -->

## Notes

## History
