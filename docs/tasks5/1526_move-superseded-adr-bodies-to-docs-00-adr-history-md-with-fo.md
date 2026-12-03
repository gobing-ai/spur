---
schema_version: 1
name: Move superseded ADR bodies to docs/00_ADR-history.md with forwarding stubs
status: todo
template: feature-impl
created_at: 2026-12-03T00:42:58.295Z
updated_at: "2026-12-03T00:42:58.446Z"
feature_id: F951
priority: P3
tags:
  - docs
  - adr
  - governance
  - f951

---

## 1526. Move superseded ADR bodies to docs/00_ADR-history.md with forwarding stubs

### Background

Implements: R4 — Superseded ADR bodies move to a history ledger with numbers and anchors preserved; R5 — Decision ADRs are untouched

Blocked on operator authorization for a docs/99_PROJECT_CONSTITUTION.md §6.8 doc-map edit (a new authority file). The constitution forbids deleting ADR IDs and requires keeping rationale and amendment history (§6.1), and requires heading references to survive moves (line 116). Superseded: ADR-013 (→014), 042 and 052 (→116), 046 (→047), 061 (→078), 065 (→130), 071 (→140), 083 (→090); retired: ADR-141 (2026-11-13, ADR-138 amendment). ADR-123/125 are excluded by the spur decision deferral.

Design: docs/design/data-output-contracts.md §4.2 (F951, proposed); eval report .spur/run/1519edf4-87b2-404c-99d4-33970faa606e-idea-eval-report.md.

### Requirements

- [ ] R1. Record the operator authorization for the §6.8 doc-map edit before writing.
- [ ] R2. Create docs/00_ADR-history.md holding the verbatim bodies of ADR-013, 042, 046, 052, 061, 065, 071, 083 and 141, numbers, titles and dates unchanged.
- [ ] R3. In docs/00_ADR.md each moved entry keeps its ## ADR-NNN: heading and status line plus one forwarding link to the history file; no ID is renumbered or deleted.
- [ ] R4. Add the history file to the constitution doc map and the AGENTS.md doc map.
- [ ] R5. Every existing link to a moved heading still resolves (rg over docs, plugins, AGENTS.md); ADR-123/125 text is byte-identical.

### Acceptance Criteria

- [ ] AC1 — Superseded ADR bodies move to a history ledger with numbers and anchors preserved
- [ ] AC2 — Decision ADRs are untouched

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: a history satellite with forwarding stubs (constitution line 116). Rejected: condensing in place (drops rationale, §6.1) and deleting entries (forbidden). Invariant: ADR numbering and anchors unchanged.

### Plan

1. Failure cases first: a doc-drift or contract check that parses 00_ADR.md bodies (e.g. Status regexes); anchor links that target text inside a moved body.
2. Move bodies with a script that copies each block verbatim and leaves the stub.
3. Edit the doc maps.
4. bun run spur-check-feature for drift/contract checks; rg anchors.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
