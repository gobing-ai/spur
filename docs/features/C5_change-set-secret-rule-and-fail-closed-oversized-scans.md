---
schema_version: 1
id: "C5"
name: "Change-set secret rule and fail-closed oversized scans"
status: done
priority: P2
tags: []
created_at: "2026-12-23T05:59:59.221Z"
updated_at: "2026-12-23T19:41:21.247Z"
---

# C5: Change-set secret rule and fail-closed oversized scans

## Goal

Secret detection for commit and changelog evidence is owned by one reviewable, overridable spur rule instead of a shell pattern copied between commands, and no secret scan can report clean while having silently skipped an oversized file.

## Scope

- In: a dedicated secrets rule and on-demand preset carrying the current gitmsg patterns with unchanged matching.
- In: `/sp:dev-gitmsg` and `/sp:dev-changelog` consuming that preset over the captured change set, with redacted reporting and fail-closed verdicts.
- In: oversized-file reporting in `@gobing-ai/ts-rule-engine` (ts-libs), its release, and the Spur version bump with justified exclusions for generated artifacts.
- In: the affected tests, invariants, rule documentation and design satellite.
- Out: adding the rule to `recommended-pre-check`, `recommended-post-check` or `strict-check`.
- Out: moving the frozen capture (temporary object store, immutable tree, drift identity) out of shell.
- Out: `spur builder pr-check` hygiene patterns and redaction code such as `scrubSecrets`.
- Out: widening what the patterns match, including uppercase credential keys (filed as a follow-up feature).
- Out: new public `spur` nouns, verbs or flags.

## Acceptance Criteria

```gherkin
Feature: Change-set secret rule and fail-closed oversized scans

  @core
  Scenario: R1 — A dedicated rule preset owns the change-set secret patterns
    # covers: I1, I11
    Given the bundled rule catalog
    When the change-set secret preset runs over one synthetic sample of each credential form the gitmsg pattern matched before
    Then every sample is reported with its credential category
    And a clean sample reports no findings

  @core
  Scenario: R2 — The standing quality gate does not run the change-set secret rule
    # covers: I5
    Given the recommended pre-check, recommended post-check and strict-check presets
    When each preset is resolved
    Then none of them includes the change-set secret rule

  @core
  Scenario: R3 — Commit-message evidence is withheld when the captured change set holds a secret
    # covers: I3, I4
    Given a repository whose captured change set contains a synthetic token on a changed line
    When commit-message evidence is gathered
    Then gathering stops and names the affected file
    And neither the token nor the diff appears in the output

  @core
  Scenario: R4 — Commit-message evidence is withheld when the secret scan cannot give a verdict
    # covers: I3
    Given a captured change set and a secret scan that is unavailable, fails, or returns no usable result
    When commit-message evidence is gathered
    Then gathering stops with the reason
    And the diff is not shown

  @core
  Scenario: R5 — The captured change set stays frozen and private to the run
    # covers: I2
    Given a repository with uncommitted changes
    When commit-message evidence is gathered with the rule-based scan
    Then the evidence describes one immutable tree with its drift identity
    And no captured object or scan artifact remains in the repository afterwards

  @core
  Scenario: R6 — A large captured change set is scanned completely or refused
    # covers: I8
    Given a captured change set larger than the engine's per-file limit with a synthetic token near its end
    When commit-message evidence is gathered
    Then the token is detected
    And a change set holding a single line too large to scan is refused

  @core
  Scenario: R7 — Changelog evidence redacts sensitive commit subjects through the same rule
    # covers: I6
    Given a release range in which one commit subject contains a synthetic token
    When changelog evidence is gathered
    Then that subject is replaced by the redaction marker and the other subjects are unchanged
    And a scan that gives no verdict stops the gathering

  @core
  Scenario: R8 — The command procedures no longer carry their own secret pattern
    # covers: I7
    Given the published gitmsg and changelog procedures
    When their secret handling is inspected
    Then both refer to the shared rule preset and neither defines a secret pattern
    And their stated tool requirements include the rule runner

  @core
  Scenario: R9 — A secret scan reports an oversized file instead of passing it silently
    # covers: I9
    Given a file above the engine's per-file limit inside a secret rule's scope
    When the secret rule is evaluated
    Then the result names the unscanned file as an evaluation error
    And the rule run does not succeed

  @edge
  Scenario: R10 — Other content rules disclose oversized files without failing
    # covers: I9
    Given a file above the engine's per-file limit inside the scope of a content rule that is not a secret scan
    When that rule is evaluated
    Then the result discloses the unscanned file at informational severity
    And the rule run outcome is otherwise unchanged

  @core
  Scenario: R11 — Spur adopts the reporting engine with a passing gate on a built tree
    # covers: I10, I12
    Given Spur depends on the released engine that reports oversized files
    When the quality gate runs on a tree containing generated build artifacts
    Then the gate passes
    And only generated artifacts are excluded from the secrets rule, each with a stated reason
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1694 | Report oversized files from ts-rule-engine content scans | done |
| 1695 | Adopt the reporting rule engine and exclude oversized generated files | done |
| 1693 | Move gitmsg and changelog secret patterns into a change-set rule preset | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-23T08:08:37.040Z backlog → active (system)
- 2026-12-23T19:41:19.823Z active → verifying (system)
- 2026-12-23T19:41:21.247Z verifying → done (system)

