---
schema_version: 1
name: Fix task template comment leaks, Review Findings preservation, and frontmatter alignment
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-17T23:12:28.058Z"
feature_id: F98
priority: P2
tags:
  - templates
  - planning
estimate_hours: 2.5

---

## 1614. Fix task template comment leaks, Review Findings preservation, and frontmatter alignment

### Background

extractTemplateBodies (packages/domain/src/planning/task-skeleton.ts:169-182) leaks verbose HTML authoring comments from config/templates/task/*.md into created tasks instead of SECTION_GUIDANCE; TaskCreateOps drops review.md's #### Review Findings table whenever --feature or --background is passed; all 6 task templates declare profile/type instead of template: <variant> and contain inaccurate spur task check / done checkbox enforcement claims; and pipeline-eval/*.md scenarios omit (req: R<n>).

### Requirements

- [ ] R1. Update `extractTemplateBodies` in `packages/domain/src/planning/task-skeleton.ts` to strip HTML `<!-- ... -->` comments when extracting template section bodies so created tasks fall back cleanly to `SECTION_GUIDANCE` when no literal scaffold content remains.
- [ ] R2. Update `TaskCreateOps` (`packages/app/src/services/task-create-ops.ts:218-226`) so `review.md`'s `#### Review Findings` table is preserved even when `--feature <id>` or `--background` is provided, and populate `feature-impl.md`'s `### References` when `--feature` is supplied.
- [ ] R3. Align all 6 `config/templates/task/*.md` frontmatter blocks (`template: <variant>`, removing stale `profile`/`type` drift), correct their `spur task check` / `done` checkbox guidance comments, add `(req: R<n>)` to `config/templates/pipeline-eval/*.md` scenarios, and rebuild `apps/cli/config/`.

### Acceptance Criteria

- [ ] AC1 — Task creation strips HTML template comments and preserves Review Findings (req: R1, R2)
- [ ] AC2 — Task template frontmatter and guidance comments match task-check behavior (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Strip HTML comments via non-greedy `/<!--[\s\S]*?-->/g` before checking whether a template section has literal content; append `review.md`'s structured subheading after supplied background/feature intro rather than discarding it.
- **Verification:** `packages/domain/tests/planning/task-skeleton.test.ts`, `packages/app/tests/services/task-create-ops.test.ts`, and `spur task create` + `spur task check` across all 6 variants.

### Plan

- [ ] Add failing regression tests for HTML comment stripping and `review` template `#### Review Findings` with `--feature` / `--background`.
- [ ] Implement fixes in `task-skeleton.ts` and `task-create-ops.ts`.
- [ ] Align all 6 `config/templates/task/*.md` files and `config/templates/pipeline-eval/*.md` scenario tags.
- [ ] Rebuild `apps/cli/config/` and run domain + app task tests.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
