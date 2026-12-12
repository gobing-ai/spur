---
schema_version: 1
name: Ship the read-only Board Files explorer
status: todo
template: feature-impl
created_at: 2026-12-12T07:24:26.133Z
updated_at: "2026-12-12T07:24:26.322Z"
feature_id: L
priority: P2
estimate_hours: 3

---

## 1572. Ship the read-only Board Files explorer

### Background

Board users need an in-context project source and document viewer.

Implements: R1 — Files is available in the default Board navigation; R2 — Expand a project folder and select a file; R3 — Preview code and document source with syntax highlighting; R4 — File review is read-only and confined to the project

### Requirements

- [ ] R1. Expose Files as a separate built-in Board destination by default.
- [ ] R2. Keep an expandable project tree on the left and the selected file in the main panel.
- [ ] R3. Show original source with supported syntax highlighting and plain-text fallback.
- [ ] R4. Keep the explorer read-only, confine it to the serving project's eligible files, and show actionable preview failure states.

### Acceptance Criteria

- [ ] AC1 — Files is available in the default Board navigation
- [ ] AC2 — Expand a project folder and select a file
- [ ] AC3 — Preview code and document source with syntax highlighting
- [ ] AC4 — File review is read-only and confined to the project

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Reuse Board module discovery and the shared header and shell. A typed GET API delegates bounded file access to packages/app. Use the Git inventory to exclude ignored local files. Commit snapshot reads would miss changes under review, while a raw directory traversal would include runtime metadata. See docs/design/board-file-explorer.md.

### Plan

- [ ] Add a repeatable Board and API verification fixture that fails before implementation.
- [ ] Add the confined inventory and bounded text read, then expose the typed routes.
- [ ] Register Files and render the split tree and syntax preview.
- [ ] Run the browser flow, boundary cases, build and repo gates.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
