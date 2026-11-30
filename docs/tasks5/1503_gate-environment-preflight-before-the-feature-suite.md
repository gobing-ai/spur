---
schema_version: 1
name: "Gate: environment preflight before the feature suite"
status: todo
template: issue
created_at: 2026-11-30T00:00:29.888Z
updated_at: "2026-11-30T00:06:11.131Z"

feature_id: H16
---

## 1503. Gate: environment preflight before the feature suite

### Background

Captured from the creation title: "Gate: environment preflight before the feature suite".

### Requirements

- [ ] R1: before launching the suite, probe what the suite needs: create/remove a git worktree, write .spur/spur.db, spawn a child process.
- [ ] R2: a failed probe fails in seconds with the capability and the OS error, instead of failing tests deep in the suite.
- [ ] R3: evidence: in a sandbox that blocks .git/worktrees, pipeline-eval tests failed with 'could not create directory of .git/worktrees/worktree: Operation not permitted' mid-suite (run_54c2a805).

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

1. Preflight probes in the check-feature entry
2. E2E: read-only .git/worktrees fails preflight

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
