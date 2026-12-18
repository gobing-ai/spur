---
schema_version: 1
name: "{{ NAME }}"
description: ""
status: backlog
type: review
template: review
feature_id: null
parent_wbs: null
priority: P2
tags: ["review"]
dependencies: []
ac_numbering: task-local
created_at: "{{ CREATED_AT }}"
updated_at: "{{ CREATED_AT }}"
---

## {{ WBS }}. {{ NAME }}

### Background

{{ BACKGROUND }}

#### Review Findings

The code-review findings this task must address — logged here as **input** (what was found
in the reviewed PR/commit/diff). Fix in priority order (P1 → P2 → …); re-review after.

| Severity | File | Finding | Recommendation |
| -------- | ---- | ------- | -------------- |
| P1       |      |         |                |
| P2       |      |         |                |

### Requirements

<!-- Number each requirement as `- [ ] R1. <text>` (checkbox + `R<n>.`). Write-time normalization rewrites loose forms (`**R1**`, `R2:`, `- R3 -`) to this shape without changing wording; fenced code is left alone. `spur task check` errors only when Requirements is required at the task's status and its body is placeholder-only (`L3.requirements-empty`). Fill after triage/refinement from the findings. -->

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then; a Gherkin-only AC section (every `Scenario:` binds `(req: R<n>)`, no bullet items) implies `ac_altitude: task-local` and `ac_numbering: task-local` at write time. Write-time normalization rewrites bare `- AC1 …` bullets to `- [ ] AC1 — <text>` and never flips an existing checkbox; parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`; bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. `spur task check` errors only when Acceptance Criteria is required at the task's status and its body is placeholder-only (L3.ac-empty). Keep empty until the review task becomes executable work. -->

### Q&A

<!-- Clarifications, false positives, accepted risk, and triage decisions. -->

### Design

<!-- Fix approach and tradeoffs if the findings require design judgment. `spur task check` errors when Design is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Plan

- [ ] Fix P1 findings
- [ ] Fix P2 findings
- [ ] Fix all the remaining findings if any
- [ ] Re-review the changed code

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands/checks run, outcomes, coverage claim or N/A. -->

### Review

Post-implementation reflection — filled **after** the first fix round: what went wrong, what
remains to fix before closing, and any **back-issues** (new findings surfaced by the fix).

| Severity | File | Finding | Recommendation |
| -------- | ---- | ------- | -------------- |
| P1       |      |         |                |
| P2       |      |         |                |

### References

<!-- Links to source review, dogfood report, PR/diff, related tasks, or external references. -->

### History
