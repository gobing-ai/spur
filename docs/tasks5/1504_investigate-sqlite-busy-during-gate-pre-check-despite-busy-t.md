---
schema_version: 1
name: Investigate SQLite busy during gate pre-check despite busy_timeout
status: todo
template: issue
created_at: 2026-11-30T00:00:30.749Z
updated_at: "2026-11-30T00:06:11.669Z"

feature_id: H16
---

## 1504. Investigate SQLite busy during gate pre-check despite busy_timeout

### Background

Captured from the creation title: "Investigate SQLite busy during gate pre-check despite busy_timeout".

### Requirements

- [ ] R1: reproduce 'database is busy' at test-pre-check while the local spur server holds .spur/spur.db (run_58c6b14e, 2026-11-29); busy_timeout is already 30s (packages/domain/src/db.ts:19).
- [ ] R2: identify the long writer or the connection opened without busy_timeout (e.g. openExistingDb paths) and confirm journal_mode is WAL.
- [ ] R3: fix the root cause; pre-check rule reads use a read-only connection where possible.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

1. Reproduce with server running
2. Trace connections/pragmas
3. Fix and add a regression check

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
