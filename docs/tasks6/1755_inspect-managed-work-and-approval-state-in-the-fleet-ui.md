---
schema_version: 1
name: Inspect managed work and approval state in the fleet UI
status: todo
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-29T21:55:06.279Z"
feature_id: G95
priority: P1
complexity: complex

dependencies: ["1751", "1752", "1753", "1754"]
---

## 1755. Inspect managed work and approval state in the fleet UI

### Background

SP-FLEET-008 · Feature G95 R12. Use the repository UI design and accessible status labels. Read from the same authorized assignment view as MCP. See DESIGN.md:3 and docs/design/universal-agent-fleet.md:89.

### Requirements

- [ ] R1. Inspect linked work from the operator view. When an operator filters by parent, deployment and state and navigates the result using the keyboard, the view exposes authorized evidence, approval state and observation age while preserving project metrics and hiding unauthorized data.

### Acceptance Criteria

- [ ] AC1 — Inspect linked work from the operator view

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend the existing operator views and authorized read models. Use project design tokens, visible focus and accessible status labels. Keep WBS metrics independent. The main review risk is browser and service visibility.

Integrated proof for R12 on the assembled tree before certification. Launch the integrated server and UI with a scoped operator and a hidden project. In a real browser filter by parent, deployment and state using the keyboard. Save browser trace and redacted responses showing the blocked child, failed attempt and evidence without exposing hidden work. Repeat the integrated MCP to A2A proof before certification.

### Plan

- [ ] Start from DESIGN.md:3. Add a failing fixture for browser and service visibility and capture the baseline.
- [ ] Extend the existing operator views and authorized read models. Use project design tokens, visible focus and accessible status labels. Keep WBS metrics independent.
- [ ] After integration, verify G95 R12. Launch the integrated server and UI with a scoped operator and a hidden project. In a real browser filter by parent, deployment and state using the keyboard.
- [ ] Save browser trace and redacted responses showing the blocked child, failed attempt and evidence without exposing hidden work. Repeat the integrated MCP to A2A proof before certification. Attach a sanitized transcript and actual observations to 1755.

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

