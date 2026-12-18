---
schema_version: 1
name: "{{ NAME }}"
description: ""
status: backlog
type: brainstorm
template: brainstorm
feature_id: null
parent_wbs: null
priority: P2
tags: []
dependencies: []
ac_numbering: task-local
created_at: "{{ CREATED_AT }}"
updated_at: "{{ CREATED_AT }}"
---

## {{ WBS }}. {{ NAME }}

### Background

{{ BACKGROUND }}

### Requirements

<!-- Number each requirement as `- [ ] R1. <text>` (checkbox + `R<n>.`). Write-time normalization rewrites loose forms (`**R1**`, `R2:`, `- R3 -`) to this shape without changing wording; fenced code is left alone. `spur task check` errors only when Requirements is required at the task's status and its body is placeholder-only (`L3.requirements-empty`). Keep empty if not applicable. -->

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then; a Gherkin-only AC section (every `Scenario:` binds `(req: R<n>)`, no bullet items) implies `ac_altitude: task-local` and `ac_numbering: task-local` at write time. Write-time normalization rewrites bare `- AC1 …` bullets to `- [ ] AC1 — <text>` and never flips an existing checkbox; parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`; bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. `spur task check` errors only when Acceptance Criteria is required at the task's status and its body is placeholder-only (L3.ac-empty). Keep empty if not applicable. -->

### Q&A

<!-- Questions, answers, assumptions, and decision notes from the brainstorm. -->

### Design

<!-- Candidate approaches, tradeoffs, and selected direction. `spur task check` errors when Design is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Plan

<!-- Follow-up steps or task/feature creation plan once the idea is ready to execute. `spur task check` errors when Plan is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Solution

<!-- Final synthesized recommendation or output from the brainstorm. -->

### Testing

<!-- Validation performed for claims, links, or feasibility. Use N/A when not applicable. -->

### Review

<!-- Risks, open concerns, and follow-up review notes. -->

### References

<!-- Links to docs, examples, related tasks/features, or external references. -->

### History
