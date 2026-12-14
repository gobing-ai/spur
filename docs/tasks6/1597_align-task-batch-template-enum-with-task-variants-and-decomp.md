---
schema_version: 1
name: Align task-batch template enum with TASK_VARIANTS and decomposition docs
status: todo
template: issue
created_at: 2026-12-14T07:54:01.354Z
updated_at: "2026-12-14T07:54:10.232Z"

---

## 1597. Align task-batch template enum with TASK_VARIANTS and decomposition docs

### Background

Three sources disagree on task template variants:

- `packages/domain/src/planning/schema.ts:124` declares `TASK_VARIANTS`: standard, feature-impl, issue, review, meta, brainstorm.
- `config/workflows/@gobing-ai/spur/schemas/task-batch.schema.json` accepts only feature-impl, issue, review and meta.
- `decomposition.md:175` and `:579` tell agents to use `default`, which is in neither list.

Observed in idea run e30927a1 (feature A372), 2026-12-14. A decomposition batch that followed the docs (`template: "default"`) failed `batch-create-run`. The idea pipeline recorded only a `.failed` sentinel and re-entered decompose, which deletes the batch file. The cause was therefore not visible, and one decompose round was lost.

### Requirements

- [ ] R1. task-batch.schema.json's template enum accepts exactly the variants in packages/domain/src/planning/schema.ts:124 (TASK_VARIANTS: standard, feature-impl, issue, review, meta, brainstorm), derived or parity-tested, never hand-copied.
- [ ] R2. plugins/sp/skills/spec-decomposition/references/decomposition.md:175 and :579 name the same variants (standard, not default).
- [ ] R3. A batch item with an unknown template fails spur task batch-create with a non-zero exit naming the item index and the allowed values.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Use a regression scenario proving the bug is fixed. -->

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

1. Write the failing check first: batch-create with template standard must pass, template default must fail naming the item.
2. Make the schema enum match TASK_VARIANTS (generate it or add a parity test).
3. Fix decomposition.md lines 175 and 579.
4. Run the idea-pipeline definition and task-service tests.

### Root Cause

<!-- Verified underlying cause with file:line evidence. Fill once reproduced/isolated. -->

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: regression command(s), outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to failing logs, related issues, tasks, docs, or external references. -->

### History
