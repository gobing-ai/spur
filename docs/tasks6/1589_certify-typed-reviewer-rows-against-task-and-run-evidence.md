---
schema_version: 1
name: Certify typed reviewer rows against task and run evidence
status: todo
template: feature-impl
created_at: 2026-12-14T06:58:41.690Z
updated_at: "2026-12-14T06:59:05.260Z"
feature_id: L
priority: P2
estimate_hours: 6

---

## 1589. Certify typed reviewer rows against task and run evidence

### Background

Implements R1 — Typed reviewer rows resolve to task criteria and current-run evidence; R2 — Verdict calculation and Testing projection remain deterministic.

### Requirements

- [ ] R1. Validate typed review rows against declared task and feature identities and validate evidence references against the current run before recording MET.
- [ ] R2. Preserve supported legacy Markdown input, canonical artifact compatibility, deterministic aggregation and Testing rendering.

### Acceptance Criteria

- [ ] AC1 — Typed reviewer rows resolve to task criteria and current-run evidence (req: R1)
- [ ] AC2 — Verdict calculation and Testing projection remain deterministic (req: R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:05.259Z

- Q: Where does certification authority live? A: Keep task verdict, the shared aggregate, task record, and done guards authoritative.
- Q: How does migration work? A: Keep the existing Markdown path for legacy producers and fail closed when a typed submission is present but invalid.

### Design

Extend the task verdict intake around packages/app/src/services/task-verdict.ts:51 and apps/cli/src/commands/task/verdict.ts:38. Use stable R and AC identifiers and current-run evidence references; check provenance and executable proof before accepting MET. Treat malformed typed input as a certification failure and keep the Markdown path for legacy producers. Keep packages/app/src/services/verify-verdict.ts:271 and packages/app/src/services/task-record.ts:278 authoritative for aggregation and rendering.

### Plan

1. Write CLI-to-corpus E2E proofs covering valid typed and Markdown input, missing, stale and foreign evidence, invalid IDs, and equivalent Testing output.
2. Add typed intake and evidence validation to task verdict and update the review producer in the existing pipeline after workflow-edit authorization.
3. Verify that a rejected artifact cannot close the task and document the input contract and migration.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
