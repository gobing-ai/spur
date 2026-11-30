---
schema_version: 1
name: "Gate: fail fast on per-file coverage before the full suite"
status: todo
template: issue
created_at: 2026-11-30T00:00:27.744Z
updated_at: "2026-11-30T00:06:10.031Z"

feature_id: H16
---

## 1501. Gate: fail fast on per-file coverage before the full suite

### Background

Captured from the creation title: "Gate: fail fast on per-file coverage before the full suite".

### Requirements

- [ ] R1: before the repo-wide suite, run the tests that cover changed source files with coverage and apply the per-file thresholds from bunfig.toml to those files.
- [ ] R2: a threshold miss fails in seconds with the file, metric and value; the full suite is not started.
- [ ] R3: the full-suite coverage check stays authoritative (no threshold weakening).
- [ ] R4: evidence: agent-run-executor.ts 87.88% < 90% surfaced only after a 10-minute run (I621, run_fcd942e5).

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

1. Map changed files to covering tests (scripts/spur-dev.ts run-tests)
2. Add the pre-pass to check-feature ordering
3. E2E: drop coverage on one file; assert fast fail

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
