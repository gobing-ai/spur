---
schema_version: 1
id: "A341"
name: "Search as a Files-module modal with rich context results and scheduled zg index refresh"
status: done
priority: P2
tags: []
created_at: "2026-12-21T22:46:38.974Z"
updated_at: "2026-12-21T23:52:54.123Z"
---

# A341: Search as a Files-module modal with rich context results and scheduled zg index refresh

## Goal

Make repository search a lightweight, in-context tool instead of a standalone Board module: operators open it as a modal from the Files module's left panel, judge hits in place from syntax-highlighted, line-numbered results with surrounding context, jump straight to the file, and can rely on the fuzzy (zg) route staying ready because the zg index is refreshed on a schedule.

## Scope

**In scope**
- Retire the standalone `Search` Board module (sidebar entry, route, module tests).
- Search modal dialog in the Files module, opened by a magnifier icon button in the left "Project root" panel header, mirroring the Features tree filter icon button.
- Result rendering: per-language syntax highlighting, real source line numbers, emphasized match lines, surrounding context lines.
- Additive optional per-hit context-lines field in the search contract, populated by the app search service for both exact (rg) and fuzzy (zg) hits; CLI output stays compatible.
- Choosing a hit opens the file in the Files preview.
- Operator-declared scheduled zg index refresh via the existing `scheduler.custom` path (`bootstrap.scheduler.jobs` entry in `config/config.example.yaml`) plus an ADR-147 amendment and hybrid-search design update.

**Out of scope**
- Any change to search ranking, modes, scopes, or the rg/zg backends themselves.
- A Spur-owned built-in zg indexing job, or the search service running `zg --index` (ADR-147).
- A global keyboard shortcut / command palette (filed as a follow-up feature).
- Scrolling the Files preview to the exact hit line beyond opening the file (unless trivially supported).

## Acceptance Criteria

```gherkin
Feature: Search as a Files-module modal with rich context results and scheduled zg index refresh

  @core
  Scenario: R1 — The standalone Search module is no longer a Board module
    # covers: I1, I9
    Given the Board is built with the current module set
    When an operator views the sidebar and navigates to the former search route
    Then no "Search" sidebar entry exists
    And the route no longer renders a standalone Search module
    And no test or browser proof still targets the retired Search module route

  @core
  Scenario: R2 — A search icon button in the Files left-panel header opens the search modal
    # covers: I2, I3
    Given the Files module is open with its "Project root" panel expanded
    When the operator activates the magnifier icon button in that panel header
    Then a modal search dialog opens with the query input focused
    And the button matches the Features tree filter button (ghost xs Button, icon-only, aria-label, title, aria-haspopup="dialog", aria-expanded)
    And Escape or the close control dismisses the dialog and returns focus to the button

  @core
  Scenario: R3 — The search modal keeps the hybrid search controls and degraded-backend hints
    # covers: I2
    Given the search modal is open
    When the operator submits a query with mode "auto" and scope "all"
    Then the modal calls the existing search API and renders exact and fuzzy groups
    And a skipped route still renders its reason and hint inline rather than an error state

  @core
  Scenario: R4 — Search results render syntax-highlighted code for the file's language
    # covers: I4
    Given a query matches a line in a TypeScript file and a line in a Markdown file
    When the results render in the modal
    Then each hit's code block is highlighted using the language derived from its file extension
    And the highlighting reuses the Files viewer's highlighter without adding a new dependency

  @core
  Scenario: R5 — Search results show real source line numbers with the match emphasized
    # covers: I5
    Given an exact hit at line 42 of a file
    When the hit renders in the modal
    Then a line-number gutter shows the actual file line numbers of every displayed line
    And line 42 is visually emphasized as the matched line

  @core
  Scenario: R6 — Each hit carries surrounding context lines from the search service
    # covers: I6
    Given the search service runs a query whose exact hit is at line 42 and fuzzy hit spans lines 10-14
    When the response is returned
    Then each hit includes an optional ordered list of numbered lines covering up to 3 lines before and after its match range, clamped to file bounds
    And each listed line marks whether it is a match line
    And responses without the field still validate, and `spur self search` output stays compatible

  @core
  Scenario: R7 — Choosing a result opens the file in the Files preview
    # covers: I8
    Given the search modal shows a hit for "packages/app/src/services/search.ts"
    When the operator activates that hit
    Then the modal closes and the Files preview shows that file selected in the tree

  @core
  Scenario: R8 — A scheduled job keeps the zg index refreshed through the existing scheduler
    # covers: I7
    Given the project config declares the shipped "zg-index-refresh" entry under bootstrap.scheduler.jobs
    When the server scheduler ticks that job
    Then it enqueues a scheduler.custom job that runs `zg --index` in the project root, when an index already exists, with single-flight and its configured timeout
    And the search service itself still never runs `zg --index`
    And ADR-147 and the hybrid-search design record the operator-declared refresh job as the permitted exception

  @edge
  Scenario: R9 — The zg refresh job degrades cleanly when zg is not installed
    # covers: I7
    Given zg is not on PATH
    When the zg-index-refresh job runs
    Then the job's guard exits 0 without running zg or modifying the tree, so no failed attempt recurs every tick
    And search continues to report fuzzy as skipped with its install hint

  @edge
  Scenario: R10 — Context reading is bounded for large or unreadable files
    # covers: I6
    Given a fuzzy hit points to a file that was deleted after indexing
    When the search service builds context for that hit
    Then the hit is returned with its snippet and without context lines
    And the query does not fail
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1665 | Move Board search into a Files-module modal with highlighted, line-numbered results | done |
| 1664 | Search hits carry numbered context lines and a scheduled zg index refresh job | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-21T23:19:01.729Z backlog → active (system)
- 2026-12-21T23:37:00.677Z active → verifying (system)
- 2026-12-21T23:52:54.123Z verifying → done (system)

