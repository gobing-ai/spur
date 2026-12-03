---
schema_version: 1
name: Real-agent A2A round trip and accept the ADR-148 amendment
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.792Z
updated_at: "2026-12-03T00:04:15.574Z"
feature_id: G81
priority: P1
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1511", "1512", "1513"]
---

## 1515. Real-agent A2A round trip and accept the ADR-148 amendment

### Background

Implements: R9 — A real installed agent completes an A2A round trip; R11 — Decisions and evidence are recorded in the owning documents

Existing A2A E2Es use stub workers only. The ADR-148 amendment and design §3.6 are Proposed; the plan doc still cites the member-loop error premise discovery disproved.

Design: docs/design/a2a-member-transport.md §3.6; ADR-148 amendment 2026-12-02 (docs/00_ADR.md).

### Requirements

- [ ] R1. E2E: spur self serve with A2A on and a member backed by a real installed agent; a2a client sends a read-only task, reads to terminal, cancels a queued task; replaying the first messageId returns the same task.
- [ ] R2. Write a repeatable receipt (agent, version, timings) under docs/reports.
- [ ] R3. Mark the ADR-148 amendment Accepted with consent dates for A2A-1, C2, A2A-2; update 03_ARCHITECTURE ladder text and design §3.2/§3.6 to built.
- [ ] R4. Correct docs/plans/2026-12-02-capability-convergence-simplification.md: name feature G81, follow-ups A37/K46/I626/F951/E73/A95/A822/E94, and the run-reliability evidence.
- [ ] R5. Public verbs, MCP tools and config keys unchanged apart from the removed guest verbs.

### Acceptance Criteria

- [ ] AC1 — A real installed agent completes an A2A round trip
- [ ] AC2 — Decisions and evidence are recorded in the owning documents

Task-local checks: receipt JSON present with agent+version; ADR status Accepted.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: extend the a2a-serve-e2e harness with a real-agent mode rather than a new harness. Rejected: rely on stub receipts (they never exercise a real member turn). Invariant: receipt is repeatable and records provenance.

### Plan

1. Add real-agent mode to scripts a2a-serve-e2e.
2. Run and commit the receipt.
3. Doc updates via sp:doc-evolve rules.
4. `bun run spur-check-feature`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)

