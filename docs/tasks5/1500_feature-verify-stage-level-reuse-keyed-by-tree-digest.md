---
schema_version: 1
name: "Feature verify: stage-level reuse keyed by tree digest"
status: todo
template: issue
created_at: 2026-11-30T00:00:26.694Z
updated_at: "2026-11-30T00:06:09.042Z"

feature_id: H16
---

## 1500. Feature verify: stage-level reuse keyed by tree digest

### Background

Captured from the creation title: "Feature verify: stage-level reuse keyed by tree digest".

### Requirements

- [ ] R1: spur-check-feature stages (lint, typecheck, pre-check, tests, post-check, test:heavy, contract checks) each record a PASS keyed by tree digest + stage command.
- [ ] R2: a rerun on an unchanged tree skips stages that already passed and runs only failed/unrun stages; receipt lists reused stages.
- [ ] R3: any tree change invalidates every stage (no partial-tree reasoning); whole-pass reuse (findReusableFeaturePass) unchanged.
- [ ] R4: evidence from I621 2026-11-29: a single-file coverage miss forced a full ~10-minute rerun (run_fcd942e5, 551s suite).

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

1. Design stage receipt shape in docs/design/workflow-execution-economy.md
2. Split check-feature into named stages in the runner
3. E2E: fail one stage, fix, rerun; assert only that stage ran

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
