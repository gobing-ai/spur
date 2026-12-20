---
schema_version: 1
id: "D96"
name: "Workflow and decision facility amplification"
status: done
priority: P1
tags: []
created_at: "2026-12-17T23:10:28.290Z"
updated_at: "2026-12-19T18:15:52.738Z"
---

# D96: Workflow and decision facility amplification

## Goal

Amplify Spur's native workflow and decision facilities across bundled workflows (`config/workflows/*`) and decision surfaces so workflows run reliably through typed engine primitives (`command.gate`, `decide`, `doctor.probe`, `requiresCapabilities`, `run.artifact`) instead of pre-facility shell glue, retire the no-op `rsi-loop.yaml` workflow, close decision outcome loops, and remove legacy `typesafe`-only fallback paths.

**What reaching the end looks like**

- `history-anatomy.yaml` executes deterministic CLI gates through `command.gate` and validation classification through `kind: decide`, with `doctor.probe` and `run.artifact`.
- `delegate-install-sync.yaml` and `delegate-upstream-fix.yaml` declare `failureStates: [failed]` with explicit `terminalReason`, `doctor.probe`, `requiresCapabilities`, and `command.gate` on `record`.
- Tree-mutating `agent.run` steps across `idea-pipeline.yaml`, `wrapup-pipeline.yaml`, `measured-improvement.yaml`, and `delegate-*.yaml` declare `requiresCapabilities`, and key outputs emit `run.artifact`.
- The 46 `composition-lint` advisory warnings (`shell-lines`, `agent-run-chars`, `guard-lines`) are reduced to zero (or explicitly justified baseline).
- `config/workflows-optional/rsi-loop.yaml` and its `config/pipeline-budgets.json` entry are retired with all test, doc, and promotion-inventory references updated cleanly.
- `task-evidence-support` and `gate-evidence` record outcome settlements, and legacy `typesafe`-hardcoded `decision-readiness.ts` and `defaultDecisionMaker()` are retired in favor of `DecisionService`.

## Scope

**In scope**

- `config/workflows/history-anatomy.yaml`: migrate `validate` decision call from `shell` (`spur decision run`) to `kind: decide`, convert deterministic CLI hops (`anatomy-check`, `anatomy-assert-clean`, `anatomy-publish`, `proposal-ingest`) to `command.gate`, add `doctor.probe` and `run.artifact`.
- `config/workflows/delegate-install-sync.yaml` and `config/workflows/delegate-upstream-fix.yaml`: add `failureStates: [failed]` + `terminalReason`, `doctor.probe`, `requiresCapabilities`, and `command.gate` for `record`.
- `config/workflows/idea-pipeline.yaml`, `wrapup-pipeline.yaml`, `measured-improvement.yaml`, `task-pipeline.yaml`, `feature-lifecycle.yaml`: add `requiresCapabilities` on tree-mutating `agent.run` steps, adopt `run.artifact` and `command.gate` for deterministic CLI hops, and burn down the 46 ADR-115 `composition-lint` advisory warnings.
- Retire `config/workflows-optional/rsi-loop.yaml`, remove `rsi-loop` from `config/pipeline-budgets.json`, record retirement in `config/workflow-candidates.json`, and clean up `dev-rsi.md`, `evolution.ts` dead loop code/tests, and `config/config.example.yaml`.
- Decision feedback & maker unification: settle outcomes for `task-evidence-support` and `gate-evidence`, add explicit `parameters` declarations to `idea-recommendation`, `needs-design`, and `anatomy-validation-verdict`, and retire `packages/app/src/workflow/decision-readiness.ts` and `defaultDecisionMaker()` in `decision-hitl-responder.ts`.
- Re-sync bundled `apps/cli/config/` via `build:bundle`.

**Out of scope**

- Rewriting `WorkflowEngine` dialect or adding new workflow YAML action kinds.
- Changing `task-pipeline.yaml`'s core state machine topology or HITL policy defaults.

## Acceptance Criteria

```gherkin
Feature: Workflow and decision facility amplification

  @core
  Scenario: History anatomy runs validation through native decide and command gates
    Given config/workflows/history-anatomy.yaml is loaded by WorkflowEngine
    When composition lint and workflow validation run
    Then validate invokes kind decide for anatomy-validation-verdict and deterministic CLI hops use command.gate

  @core
  Scenario: Delegate workflows declare failure states, preflight capabilities, and bounded record gates
    Given delegate-install-sync.yaml and delegate-upstream-fix.yaml
    When composition lint validates terminal reasons and capability preflight
    Then both declare failureStates with terminalReason, doctor.probe, requiresCapabilities, and command.gate on record

  @core
  Scenario: Tree-mutating workflow stages declare capability preflight and burn down composition advisories
    Given all shipped workflows in config/workflows/
    When collectCompositionAdvisory runs across config/workflows/
    Then tree-mutating agent.run steps declare requiresCapabilities and advisory warnings drop to zero

  @core
  Scenario: Retired rsi-loop workflow is removed cleanly across config, docs, and tests
    Given config/workflows-optional/rsi-loop.yaml is retired
    When workflow promotion checks, budget checks, and unit tests run
    Then rsi-loop is recorded in config/workflow-candidates.json retirements and absent from pipeline-budgets.json with all checks green

  @core
  Scenario: Decision outcomes settle and legacy typesafe-only decision paths are retired
    Given DecisionService is configured with any registered maker
    When self status readiness and evidence-mode gates run
    Then readiness and gate evaluation route through DecisionService without typesafe-only fallbacks and task-evidence-support/gate-evidence record outcomes
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1607 | Harden delegate workflows with failureStates, doctor.probe, requiresCapabilities, and command.gate | done |
| 1609 | Retire rsi-loop.yaml, settle decision outcomes, and remove legacy typesafe-only fallbacks | done |
| 1619 | Make the task-pipeline review lane run-scoped and the AC evidence contract explicit | done |
| 1608 | Add capability preflight and burn down composition-lint advisories across shipped workflows | done |
| 1606 | Migrate history-anatomy.yaml to native decide, command.gate, doctor.probe, and run.artifact | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-18T00:05:24.507Z backlog → active (system)
- 2026-12-19T18:15:51.430Z active → verifying (system)
- 2026-12-19T18:15:52.738Z verifying → done (system)

