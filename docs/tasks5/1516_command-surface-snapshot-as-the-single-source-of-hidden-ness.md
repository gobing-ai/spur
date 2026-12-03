---
schema_version: 1
name: Command-surface snapshot as the single source of hidden-ness for the surfacing gates
status: todo
template: feature-impl
created_at: 2026-12-03T00:29:30.295Z
updated_at: "2026-12-03T00:29:30.369Z"
feature_id: A37
priority: P2
tags:
  - cli
  - surface
  - a37

---

## 1516. Command-surface snapshot as the single source of hidden-ness for the surfacing gates

### Background

Implements: R2 — One command-surface snapshot is the single source of hidden-ness; R3 — A verb hidden in code but absent from the snapshot-driven gates fails the gate

Today hidden-ness is encoded twice and inconsistently: PLUMBING_MARKER is parsed only from table-format references (plugins/sp/tests/cli-surface-parity.test.ts:46,289) while fence rows hard-code hidden:false (:313), and HIDDEN_VERBS is a hardcoded map (plugins/sp/tests/help-docs-parity.test.ts:39) over a help-text capture that cannot see hidden commands (plugins/sp/tests/helpers/cli-surface.ts:45-53). apps/cli/tests/workflow-transport.test.ts:16 matches a plumbing verb in help text. Lands first so hiding verbs is data, not gate edits.

Design: docs/design/harness-surface-governance.md §4 (A37 row, proposed, pending consent C1); eval report .spur/run/d08b4955-f1ac-44eb-a96b-53aea806a9fb-idea-eval-report.md.

### Requirements

- [ ] R1. Export commandSurface(program) from apps/cli returning {noun, verb, summary, description, flags, hidden}[] from buildProgram() with a stub output sink and no project DB.
- [ ] R2. cli-surface-parity reads hidden-ness from the snapshot for table and fence references; PLUMBING_MARKER is no longer the source of truth.
- [ ] R3. help-docs-parity deletes HIDDEN_VERBS and reads hidden-ness from the snapshot; a hidden verb stays asserted registered and flag-checked.
- [ ] R4. A reference row that claims a hidden verb is public fails naming noun, verb and file.
- [ ] R5. workflow-transport.test.ts asserts registration of the plumbing verb instead of help-text membership.

### Acceptance Criteria

- [ ] AC1 — One command-surface snapshot is the single source of hidden-ness
- [ ] AC2 — A verb hidden in code but absent from the snapshot-driven gates fails the gate

Task-local checks: rg HIDDEN_VERBS plugins/sp/tests returns nothing; both parity gates green with no reference edits.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: one tree-derived snapshot reused by both gates (the help-doc-parity test already builds the tree offline, apps/cli/tests/help-doc-parity.test.ts:33-46). Rejected: growing PLUMBING_MARKER and HIDDEN_VERBS to 47 entries each (two lists, fence references cannot express hidden). Invariant: no CLI behaviour or help output changes in this task; the existing hidden agent verbs and mcp noun come out of the snapshot unchanged.

### Plan

1. List failure cases first: fence-format hidden row, hidden verb missing from help capture, public claim for a hidden verb, deleted verb still in a reference.
2. Add commandSurface() next to buildProgram.
3. Switch both gates to it; delete HIDDEN_VERBS; demote PLUMBING_MARKER to optional prose.
4. Fix workflow-transport.test.ts.
5. (cd plugins/sp && bun test tests/cli-surface-parity.test.ts tests/help-docs-parity.test.ts); (cd apps/cli && bun test tests/workflow-transport.test.ts).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
