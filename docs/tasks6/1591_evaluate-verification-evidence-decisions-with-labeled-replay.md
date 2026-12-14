---
schema_version: 1
name: Evaluate verification evidence decisions with labeled replay
status: todo
template: feature-impl
created_at: 2026-12-14T06:58:41.694Z
updated_at: "2026-12-14T06:59:22.228Z"
feature_id: L
priority: P2
estimate_hours: 4

dependencies: ["1590"]
---

## 1591. Evaluate verification evidence decisions with labeled replay

### Background

Implements R5 — Labeled replay and shadow observations inform adoption.

### Requirements

- [ ] R1. Replay independently labeled valid, irrelevant, stale and fabricated evidence through the candidate and baseline. Report false MET, unnecessary blocks, latency and fallbacks.
- [ ] R2. Produce a repeatable report that supports a future adoption decision and keeps replay observations separate from production reliability.

### Acceptance Criteria

- [ ] AC1 — Labeled replay and shadow observations inform adoption (req: R1)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:06.067Z

- Q: What determines whether the decision can advance? A: Compare against independently labeled examples and the deterministic baseline, prioritizing false MET, with unnecessary blocks and latency also reported. A future adoption decision owns any authority change.

### Design

Reuse the evaluation conventions in docs/design/decision-observability-and-adoption.md:450 and the decision runner. Compare against the deterministic baseline on identical case inputs. Count fallback separately, report false MET and false blocks against labels, and include shadow coverage and timing. Keep this task limited to evidence for a future adoption decision.

### Plan

1. Author redacted, independently labeled case fixtures and expected evaluation outputs before implementation.
2. Run the existing decision evaluation seam with real catalog policy and compare candidate and baseline results.
3. Capture the machine-readable report and repeatable command, including explicit unknowns when live evidence is unavailable.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
