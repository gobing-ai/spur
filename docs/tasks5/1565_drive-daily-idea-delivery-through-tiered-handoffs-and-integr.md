---
schema_version: 1
name: Drive daily idea delivery through tiered handoffs and integrated verification
status: backlog
template: standard
created_at: 2026-12-10T19:41:32.794Z
updated_at: "2026-12-10T19:44:01.756Z"

---

## 1565. Drive daily idea delivery through tiered handoffs and integrated verification

### Background

Captured from the creation title: "Drive daily idea delivery through tiered handoffs and integrated verification".

### Requirements

Compose existing commands for scoped planning, ready refinement, standard-tier implementation, capable verification, safe landing and gate repair.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Keep empty if this task has no objective AC yet. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen approach, key tradeoffs, invariants, and impacted surfaces. Keep snippets short. -->

### Plan

Update the command and owning contract. Validate command and adapter behavior.

### Solution

Updated dev-idea, dev-plan, dev-wrap and the spur-dev delivery reference. The controller freezes scope, runs ready checks, switches executors, reconciles worktrees and checks the integrated gate.

### Testing

Superskill validated all three commands. Project-local install to Codex, pi and omp succeeded in a temporary project. Inspected the generated skill link and receiver syntax. No live multi-agent idea delivery was exercised.

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History
