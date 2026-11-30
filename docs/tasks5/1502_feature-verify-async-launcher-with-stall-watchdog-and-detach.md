---
schema_version: 1
name: "Feature verify: async launcher with stall watchdog and detached mode"
status: todo
template: issue
created_at: 2026-11-30T00:00:28.847Z
updated_at: "2026-11-30T00:06:10.599Z"

feature_id: H16
---

## 1502. Feature verify: async launcher with stall watchdog and detached mode

### Background

Captured from the creation title: "Feature verify: async launcher with stall watchdog and detached mode".

### Requirements

- [ ] R1: replace spawnSync in feature-verification-run.ts with an async child so the verifier can heartbeat (heartbeatAt in the receipt) and watch output.
- [ ] R2: no log output for a configurable window kills the process group and records FAIL with reason STALLED (today only the 4h ceiling applies; run_54c2a805 was silent 38+ minutes).
- [ ] R3: 'feature verify --detach' (needs operator consent: public flag) runs the pass outside the calling agent's session so an agent exit does not orphan it; agents wait with one bounded 'spur workflow trace --follow --timeout'.
- [ ] R4: heartbeat staleness complements the ownerPid liveness check added 2026-11-29.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

1. Async launcher + heartbeat writer
2. Stall watchdog with process-group kill
3. Detached mode design + operator consent
4. E2E: hung child is killed and recorded STALLED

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
