---
schema_version: 1
name: Bind GTD remote writer receipts to exact-commit review and landing
status: backlog
template: standard
created_at: 2026-12-13T22:02:05.358Z
updated_at: "2026-12-15T04:48:18.986Z"

priority: P1
feature_id: G762
---

## 1579. Bind GTD remote writer receipts to exact-commit review and landing

### Background

Explicit workflow dispatch has passed a fenced Pi write and independent Antigravity review across two Spur installations. The pilot imported and landed an exact SHA through explicit Git commands. GTD currently admits only candidates with a resolved local executor. Its integration queue discovers local lanes and has no authenticated peer-to-Git-remote binding for a remote writer result. Use the pilot evidence and limitations in docs/reports/2026-12-13-fleet-orchestration-readiness.md.

### Requirements

- [ ] R1. Bind opted-in remote writers to authorized sender Git sources and require a write-fenced receiver before dispatch.
- [ ] R2. Persist an immutable commit and base identity with the accepted A2A attempt and validate that identity when importing the receipt.
- [ ] R3. Route independent review to the intended fleet member with access to the exact candidate commit, then pass that same commit through the existing integration gate.
- [ ] R4. Verify restart reattachment and single landing with an operator-approved peer on a separate host.

### Acceptance Criteria

- [ ] AC1 — An unfenced or unbound remote member receives no write request (req: R1)
- [ ] AC2 — A moving branch or mismatched base cannot substitute another commit for the accepted receipt (req: R2)
- [ ] AC3 — GTD reviews and gates the fetched SHA with independent ownership before landing that SHA once (req: R3)
- [ ] AC4 — A restarted sender reattaches to an accepted write in a separate-host pilot without repeating it (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen approach, key tradeoffs, invariants, and impacted surfaces. Keep snippets short. -->

### Plan

- [ ] Confirm the approved peer endpoint and the sender Git remote mapping.
- [ ] Reuse the GTD integration queue and prove exact-commit import, review, restart, and landing.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History
