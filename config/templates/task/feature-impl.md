---
schema_version: 1
name: "{{ NAME }}"
description: ""
status: backlog
type: task
template: feature-impl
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

<!-- Number each requirement as `- [ ] R1. <text>` (checkbox + `R<n>.`). Write-time normalization rewrites loose forms (`**R1**`, `R2:`, `- R3 -`) to this shape without changing wording; fenced code is left alone. `spur task check` errors only when Requirements is required at the task's status and its body is placeholder-only (`L3.requirements-empty`). Derive from the linked feature or refined task scope. -->

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then; a Gherkin-only AC section (every `Scenario:` binds `(req: R<n>)`, no bullet items) implies `ac_altitude: task-local` and `ac_numbering: task-local` at write time. Write-time normalization rewrites bare `- AC1 …` bullets to `- [ ] AC1 — <text>` and never flips an existing checkbox; parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`; bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. `spur task check` errors only when Acceptance Criteria is required at the task's status and its body is placeholder-only (L3.ac-empty). Do not leave placeholder AC here. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen implementation approach, key tradeoffs, invariants, and impacted surfaces. `spur task check` errors when Design is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Plan

<!-- Ordered implementation checklist or table of steps. `spur task check` errors when Plan is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
