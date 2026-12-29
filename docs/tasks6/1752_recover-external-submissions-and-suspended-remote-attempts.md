---
schema_version: 1
name: Recover external submissions and suspended remote attempts
status: todo
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-29T21:55:03.371Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1749", "1750"]
---

## 1752. Recover external submissions and suspended remote attempts

### Background

SP-FLEET-005 · Feature G95 R8, R9. One active claim per member limits concurrency. A remote wait must preserve its continuation without spawning a competing worker. See packages/app/src/services/worker-pull-service.ts:17 and docs/design/universal-agent-fleet.md:52.

### Requirements

- [ ] R1. Recover an uncertain external submission without a duplicate. When the coordinator restarts after a lost response and its lease expires, the operator sees an unknown outcome, no second dispatch and any late result is quarantined.
- [ ] R2. Resume authorized input and track cancellation. When an authorized decision resumes it under a new ID and cancellation is requested, both IDs remain correlated and pending cancellation changes to cancelled only on confirmation.

### Acceptance Criteria

- [ ] AC1 — Recover an uncertain external submission without a duplicate
- [ ] AC2 — Resume authorized input and track cancellation

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Persist intent before external I/O and append external references to the owning attempt. Keep provider waiting distinct from lease expiry. Require evidence to resume, retry or confirm cancellation. The main review risk is durable attempt recovery.

Integrated proof for R8, R9 on the assembled tree before certification. Drop the reply from a fake external service, restart the actual hub before and after binding and deliver a late result. Count submissions and inspect persisted waiting, approval, cancellation and unknown outcomes after restart.

### Plan

- [ ] Start from packages/app/src/services/worker-pull-service.ts:17. Add a failing fixture for durable attempt recovery and capture the baseline.
- [ ] Persist intent before external I/O and append external references to the owning attempt. Keep provider waiting distinct from lease expiry. Require evidence to resume, retry or confirm cancellation.
- [ ] After integration, verify G95 R8, R9. Drop the reply from a fake external service, restart the actual hub before and after binding and deliver a late result.
- [ ] Count submissions and inspect persisted waiting, approval, cancellation and unknown outcomes after restart. Attach a sanitized transcript and actual observations to 1752.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

