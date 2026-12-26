---
schema_version: 1
id: "D9612"
name: "Complete decision maker support and measured adoption"
status: done
priority: P2
tags: []
created_at: "2026-12-09T05:35:26.737Z"
updated_at: "2026-12-26T08:57:15.267Z"
---

# D9612: Complete decision maker support and measured adoption

## Goal

Make Spur's decision capability usable across every upstream built-in maker, prefer Kev for new unconfigured installations, and improve harness decisions through clear operational status and observed quality evidence.

Operator request: .spur/run/c1a57be3-10ff-43a8-8aa5-b4a7354344e3-idea-input.md.
Evaluation and execution sequence: docs/plans/2026-12-08-decision-adoption-brainstorm.md.

## Scope

- In scope: verify upstream source versus installed artifact parity; all eight lazy makers; Kev-first implicit/fresh-install defaults with explicit overrides preserved; documented prerequisites, migration and outage fallback.
- In scope: actionable human status and additive JSON readiness diagnostics, stale override warnings, workflow switch visibility, opt-in probes and explicit quality/evidence windows.
- In scope: repeatable redacted evaluation over existing decisions, optional upstream shadow comparison, outcome-backed maker/threshold/adoption recommendations and retained declared fallbacks.
- In scope: independently labeled replay and passive shadow evaluation for the task-evidence-support decision. Compare against the deterministic certification baseline and keep fixture, maker, and shadow results separately attributable.
- Reuse D96111 readiness mechanisms and D96112 served-model provenance; no duplicate storage or decision router.
- Out of scope: automatic model/toolchain installation, global config rewrites, implicit hosted escalation, new public nouns/verbs, autonomous policy mutation, broad new workflow decision points, Board/server UI, or implementation/fleet dispatch during planning.

**Daily improvement-review follow-up (2026-12-21, task 1659).** Evaluate the observed failure-class, idea-recommendation and needs-design fallbacks against independently labeled replay and deterministic eligibility, with honest confidence, error, outcome and latency evidence. Candidate changes remain evidence-gated within the existing adoption and human-approval policy. The operator authorized follow-up task filing and feature alignment; evidence is review `ir-d02fcae29e8856123a9f5cbf7` and the 2026-12-20 history window.

## Acceptance Criteria

```gherkin
Feature: Complete decision maker support and measured adoption

  @core
  Scenario: R1 — Every built-in maker is selectable with a Kev-first default and safe degradation
    # covers: I1, I2, I3
    Given the installed upstream API and artifact provenance have been verified against the upstream checkout
    And all eight built-ins have deterministic success and missing-prerequisite test cases
    When a fresh installation resolves a decision without an explicit maker
    Then kev-local is selected and all eight built-ins remain discoverable and selectable lazily
    And explicit flag project global per-decision and catalog choices retain their documented precedence
    And a missing Kev endpoint serves the declared fallback with an actionable reason
    And no toolchain installation model download hosted escalation or global config rewrite occurs implicitly
    And unknown maker names still fail before backend calls while missing credentials report unavailable backends

  @core
  Scenario: R2 — Decision status distinguishes configuration readiness liveness and measured quality
    # covers: I4
    Given makers with missing prerequisites disabled workflow switches stale overrides and sparse outcomes
    When the operator runs decision status with and without its existing probe or reliability options
    Then the report separates catalog validity selection static readiness live probe evidence and observed quality
    And unavailable makers stale overrides disabled switches and next actions are visible
    And acceptance and accuracy are distinct with unknown accuracy and the evidence window shown explicitly
    And ordinary status constructs no maker starts no process and makes no network call
    And probe calls remain opt-in bounded and excluded from production decision evidence
    And existing JSON keys and exit-code contracts remain compatible

  @core
  Scenario: R3 — Decision improvement recommendations are backed by repeatable outcome evidence
    # covers: I3, I5, I6
    Given the persisted evaluation plan feature and dependency-ordered task handoff
    And redacted labeled replay cases for existing harness decisions with an explicit fallback baseline
    When candidate makers are evaluated through existing decision and outcome services
    Then a repeatable artifact records provenance sample coverage accuracy fallback correctness latency and unavailable candidates
    And optional upstream shadow evaluation never changes the primary served answer and records its additional cost
    And maker threshold and adoption recommendations cite observed outcomes rather than acceptance or agreement alone
    And insufficient evidence produces an unknown-quality recommendation instead of a superiority claim
    And no config threshold workflow switch or authority policy is changed automatically

  @core
  Scenario: R4 — Labeled replay and shadow observations inform adoption
    Given independently labeled valid, irrelevant, stale, and fabricated evidence cases
    When the candidate and deterministic baseline are evaluated and shadow results reviewed
    Then a repeatable report records false MET, unnecessary blocks, latency, and fallback counts
    And any proposal to let a decision affect certification cites the report

  @core
  Scenario: R5 — Daily decision reliability failures are evaluated against labeled replay
    Given the 21 recorded fallback decisions across failure-class idea-recommendation and needs-design
    And independently labeled redacted cases with deterministic eligibility and baseline outcomes
    When the existing decision evaluation harness compares a candidate with the baseline
    Then the report separates correct and incorrect accepted decisions fallback reasons confidence latency and unknown labels
    And any maker or policy improvement is supported by measured evidence with declared fallbacks and operator gates preserved
    And unavailable or inconclusive replay produces an explicit evidence-backed deferral
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1723 | Send decisions the right evidence and pick a maker per decision | done |
| 1659 | Restore decision-maker reliability with labeled replay of daily workflow failures | done |
| 1591 | Evaluate verification evidence decisions with labeled replay | done |
| 1561 | Establish outcome-backed decision evaluation and adoption evidence | done |
| 1560 | Make decision status operationally clear and actionable | done |
| 1559 | Enable every decision maker with Kev-first defaults | done |
<!-- END AUTO-GENERATED -->

## Notes

R4 uses the deterministic baseline from F97 (1589) and the shadow observations from D96113 (1590). Task 1591 owns evaluation. Scenario provenance: L R5.

## History

- 2026-12-09T06:50:09.012Z backlog → active (system)
- 2026-12-15T06:25:03.720Z active → verifying (system)
- 2026-12-15T06:25:04.716Z verifying → done (system)
- 2026-12-20T01:03:58.056Z moved P2 → D9612 (system)
- 2026-12-21T20:00:10.012Z done → active (system)
- 2026-12-24T01:12:23.637Z active → verifying (system)
- 2026-12-24T01:12:24.553Z verifying → done (system)
- 2026-12-26T08:20:44.045Z done → active (system)
- 2026-12-26T08:39:40.407Z active → verifying (system)
- 2026-12-26T08:57:15.267Z verifying → done (system)

