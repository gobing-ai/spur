---
schema_version: 1
name: "{{ NAME }}"
description: ""
status: backlog
type: issue
template: issue
feature_id: null
parent_wbs: null
priority: P2
tags: ["bug"]
dependencies: []
ac_numbering: task-local
created_at: "{{ CREATED_AT }}"
updated_at: "{{ CREATED_AT }}"
---

## {{ WBS }}. {{ NAME }}

### Background

{{ BACKGROUND }}

### Requirements

<!-- Number each requirement as `- [ ] R1. <text>` (checkbox + `R<n>.`). Write-time normalization rewrites loose forms (`**R1**`, `R2:`, `- R3 -`) to this shape without changing wording; fenced code is left alone. `spur task check` errors only when Requirements is required at the task's status and its body is placeholder-only (`L3.requirements-empty`). Include repro/expected behavior if it helps traceability. -->

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then; a Gherkin-only AC section (every `Scenario:` binds `(req: R<n>)`, no bullet items) implies `ac_altitude: task-local` and `ac_numbering: task-local` at write time. Write-time normalization rewrites bare `- AC1 …` bullets to `- [ ] AC1 — <text>` and never flips an existing checkbox; parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`; bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. `spur task check` errors only when Acceptance Criteria is required at the task's status and its body is placeholder-only (L3.ac-empty). Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. `spur task check` errors when Design is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Plan

<!-- Ordered debugging/fix checklist. `spur task check` errors when Plan is placeholder-only at a status where it is required (`L3.required-section-placeholder`). -->

### Root Cause

<!-- Verified underlying cause with file:line evidence. Fill once reproduced/isolated. -->

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: regression command(s), outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to failing logs, related issues, tasks, docs, or external references. -->

### History
