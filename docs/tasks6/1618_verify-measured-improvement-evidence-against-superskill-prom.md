---
schema_version: 1
name: Verify measured improvement evidence against Superskill promotion requirements
status: todo
template: standard
created_at: 2026-12-17T23:32:11.993Z
updated_at: "2026-12-17T23:33:01.980Z"
feature_id: I651
priority: P2
estimate_hours: 3

dependencies: ["1617"]
---

## 1618. Verify measured improvement evidence against Superskill promotion requirements

### Background

Spur retains input identities, evaluation evidence, final validation and lineage (docs/design/measured-improvement.md:90). Superskill owns artifact validation and application; pilot evidence must bind the reviewed candidate and the original base.

### Requirements

- [ ] R1. Verify whether the I65/I66 receipt can carry source/base and candidate digest, required evaluation outcomes, execution identity and trace availability for a Superskill consumer.
- [ ] R2. Document a minimal versioned extension only for a demonstrated missing field or boundary, with missing, mismatched and unsupported evidence examples; keep local standalone replay usable.
- [ ] R3. Cite the existing owners for all covered pstack techniques; avoid new execution or storage machinery.

### Acceptance Criteria

- [ ] AC1 — Existing receipts support a decision on portable evidence (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Consumer contract review using the actual pilot receipts and existing versioned evidence fields. Prefer current artifact format and explicit qualification result. Where necessary specify additive fields at an established receipt boundary; implement only in a separate approved follow-up after the pilot.

### Plan

- [ ] Inspect the pilot artifact and I66 lineage receipt.
- [ ] Compare each consumed field with Superskill source and candidate identity requirements.
- [ ] Record positive and negative receipt examples, missing evidence and ownership decision.
- [ ] Report any justified follow-up through the existing ideation process.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History
