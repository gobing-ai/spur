---
schema_version: 1
name: Tool-to-verb map and generated spur-cli inventory regions
status: todo
template: feature-impl
created_at: 2026-12-03T00:29:30.302Z
updated_at: "2026-12-03T00:29:59.460Z"
feature_id: A37
priority: P3
tags:
  - cli
  - docs
  - mcp
  - a37

dependencies: ["1516"]
---

## 1518. Tool-to-verb map and generated spur-cli inventory regions

### Background

Implements: R4 — Reference inventories are generated from the snapshot and a tool-to-verb map

plugins/sp/mcp-tools.yaml:1-11 holds one extension tool; the 41 builtin sp_* names are a name-only list (packages/app/src/services/mcp-builtin-tools.ts:9-56) and the tool-to-verb map lives only in prose (plugins/sp/skills/spur-cli/references/mcp-tools.md). The spur-cli skill is 6,449 lines; only the inventory-shaped part is derivable.

Design: docs/design/harness-surface-governance.md §4 (A37 row, proposed, pending consent C1); eval report .spur/run/d08b4955-f1ac-44eb-a96b-53aea806a9fb-idea-eval-report.md.

### Requirements

- [ ] R1. Add an optional cliVerb to each builtin tool descriptor in mcp-builtin-tools.ts; a test asserts every cliVerb resolves in the command-surface snapshot.
- [ ] R2. Add a scripts/commands source generator (ADR-130 repository-generator placement) that rewrites only <!-- generated:inventory --> regions of spur-cli references from the snapshot plus the map.
- [ ] R3. --check mode fails on drift or on a hand edit inside a generated region; a second write run produces no diff.
- [ ] R4. Convert mcp-tools.md and the per-noun inventory tables to generated regions; hand-owned semantics prose stays byte-identical outside them.
- [ ] R5. Wire --check into the existing repo-wide check in package.json.

### Acceptance Criteria

- [ ] AC1 — Reference inventories are generated from the snapshot and a tool-to-verb map

Task-local checks: generator --check clean; git diff outside generated regions of references is empty.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: descriptors carry cliVerb (one machine-readable source beside the tool names). Rejected: promoting the map into plugins/sp/mcp-tools.yaml (that file is the plugin extension manifest, not builtins), and full-file generation (drops lifecycle rules and exit semantics no metadata carries).

### Plan

1. Failure cases first: unknown cliVerb, hand edit in region, missing markers, idempotence.
2. Add cliVerb to descriptors.
3. Write the generator and --check.
4. Insert markers and regenerate.
5. Run generator twice; run --check; bun run spur-check.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
