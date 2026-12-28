---
schema_version: 1
name: Record task complexity with a per-task override
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.160Z
updated_at: "2026-12-28T22:26:23.050Z"
feature_id: B22
priority: P2
tags:
  - routing
  - task-schema
estimate_hours: 3

---

## 1735. Record task complexity with a per-task override

### Background

Nothing records how difficult a task is, and priority measures importance instead. Routing needs a difficulty value that planning sets and the operator can change.

Implements:
- R11 — design records task complexity

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E3 D1 L3 C1 R0 = 8; separate because it is a public task-schema change usable without the policy.

**Refine corrections (2026-12-28)**

- The estimate path converts numbers (task-update-ops.ts:96). Complexity needs enum validation, and show.ts:82 currently emits raw frontmatter. The planning record alone cannot establish flag authorization. Validate the enum separately and expose effective JSON values.

### Requirements

- [ ] R1. Add optional `complexity` (`simple`, `normal`, `complex`) to task frontmatter and to batch items.
- [ ] R2. Add `spur task update <wbs> --complexity <value>`; reject other values and name the accepted ones.
- [ ] R3. Show complexity in `spur task show --json`; when it is missing, readers treat it as `normal` and report it as defaulted.
- [ ] R4. Make the planning and refine guidance set complexity when a task's design is completed, with a one-line reason in Design.

### Acceptance Criteria

- [ ] AC1 — design records task complexity (req: R1; R2; R3; R4)

Focused checks: the task update and batch-create CLI suites, plus the plugin CLI-surface parity suite.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 4): use the estimate field’s plumbing for the enum: `packages/domain/src/planning/schema.ts`, `task-create-ops.ts`, `task-update-ops.ts`, `apps/cli/src/commands/task/update.ts` and `apps/cli/schemas/task-batch.schema.json`.

Reason: the precedent already covers validation, batch creation and update.

Rejected: deriving complexity from priority or hours, because neither measures difficulty.

Invariants: existing tasks stay valid without the field; changing complexity does not change the planning digest, so it never invalidates an approval.

Guidance: simple = mechanical and well-specified; normal = default; complex = cross-module, or carrying concurrency, migration or security risk. The original filing reports consent on 2026-12-28. Verify the operator record before implementing the flag.

Use a shared TaskComplexity enum in the domain schema for both inputs. Validate before writes, including all batch items before creation. Add complexity to the update field allowlist and CLI option dispatch and diagnostics. Preserve raw frontmatter and expose effective complexity and complexityDefaulted as sibling JSON fields in full show output. Share the same default with 1736. Preserve an explicit value on repeat refinement, including when the design changes. The digest at task-readiness.ts:411 excludes this metadata. Public flag implementation requires confirmed operator consent under ADR-051. No routing changes here.

### Plan

1. In apps/cli/tests/commands/task/{update,batch-create}.test.ts round-trip all values through show, distinguish missing from explicit normal, reject invalid inputs without partial writes and compare planning digests before and after an override.
2. Write failing CLI checks for update, invalid value and batch create.
3. Add the field using the shared enum.
4. Update the refine and decomposition references and the `spur task` CLI reference.
5. Run the focused domain, app, CLI and plugin suites, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
