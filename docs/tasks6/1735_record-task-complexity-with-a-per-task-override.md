---
schema_version: 1
name: Record task complexity with a per-task override
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.160Z
updated_at: "2026-12-28T22:51:59.619Z"
feature_id: B22
priority: P2
tags:
  - routing
  - task-schema
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Add optional `complexity` (`simple`, `normal`, `complex`) to task frontmatter and to batch items.
- [x] R2. Add `spur task update <wbs> --complexity <value>`; reject other values and name the accepted ones.
- [x] R3. Show complexity in `spur task show --json`; when it is missing, readers treat it as `normal` and report it as defaulted.
- [x] R4. Make the planning and refine guidance set complexity when a task's design is completed, with a one-line reason in Design.

### Acceptance Criteria

- [x] AC1 — design records task complexity (req: R1; R2; R3; R4)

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

- [x] In apps/cli/tests/commands/task/{update,batch-create}.test.ts round-trip all values through show, distinguish missing from explicit normal, reject invalid inputs without partial writes and compare planning digests before and after an override.
- [x] Write failing CLI checks for update, invalid value and batch create.
- [x] Add the field using the shared enum.
- [x] Update the refine and decomposition references and the `spur task` CLI reference.
- [ ] Run the focused domain, app, CLI and plugin suites, then `bun run spur-check`. (Focused suites and typechecks passed; `bun run spur-check` is the pipeline `gate` state's job, not run inside implement.)

### Solution

Goal: a task records its difficulty (`simple` | `normal` | `complex`) so stage routing can read it, with `normal` as the shared default. Non-goals: routing itself (1736), priority semantics. Addresses: AC1 (R1–R4).

| Change | Where |
| --- | --- |
| Shared `TASK_COMPLEXITIES` / `TaskComplexity` / `DEFAULT_TASK_COMPLEXITY` and `effectiveTaskComplexity` (default `normal`, reports defaulted) | `packages/domain/src/planning/schema.ts:91`, `packages/domain/src/planning/schema.ts:100` |
| Optional `complexity` on task frontmatter and batch item schemas | `packages/domain/src/planning/schema.ts:310`, `packages/domain/src/planning/schema.ts:446` |
| Update field allowlist plus enum validation naming the accepted values | `packages/app/src/services/task-update-ops.ts:91`, `packages/app/src/services/task-update-ops.ts:105` |
| Batch item `complexity` carried into the candidate frontmatter before the atomic write loop | `packages/app/src/services/task-create-ops.ts:172`, `packages/app/src/services/task-create-ops.ts:250`, `packages/app/src/services/task-create-ops.ts:468` |
| `spur task update --complexity <value>`, validated before any field write (no partial write) | `apps/cli/src/commands/task/update.ts:119`, `apps/cli/src/commands/task/update.ts:194`, `apps/cli/src/commands/task/update.ts:302` |
| Full `task show --json` adds effective `complexity` and `complexityDefaulted` beside raw `frontmatter` | `apps/cli/src/commands/task/show.ts:83` |
| Batch JSON schema mirrors the enum | `apps/cli/schemas/task-batch.schema.json:62` |
| Help pages document the flag | `docs/help/cmd_task.md:151`, `docs/help2/task.md:101` |
| Generated CLI reference inventory (regenerated, not hand-edited) | `plugins/sp/skills/spur-cli/references/tasks.md:110` |
| Planning/refine guidance: set complexity when Design completes, with a one-line reason | `plugins/sp/skills/spec-decomposition/references/decomposition.md:64`, `plugins/sp/skills/spur-dev/references/planning-workflow.md:226`, `plugins/sp/skills/spur-dev/references/dev-operations.md:339` |
| Design contract row marked implemented with the ADR-051 consent record | `docs/design/stage-model-routing.md:163` |
| Tests: CLI round-trip + defaulted flag, invalid value with no partial write, batch atomic persistence, planning-digest invariance | `apps/cli/tests/commands/task/update.test.ts:420`, `apps/cli/tests/commands/task/batch-create.test.ts:68`, `packages/app/tests/services/task-readiness.test.ts:533` |

Consent: ADR-051 operator consent for `spur task update --complexity` was given on 2026-12-28 and is recorded in `.spur/run/1735-escalation.md`.

Non-obvious: the planning digest (`packages/app/src/services/task-readiness.ts:411`) binds sections, featureId and template only, so a complexity override never invalidates an approval — pinned by the new digest test.

probe: not-applicable (no public CLI verb changed beyond the consented flag; flag behavior covered by the CLI update/batch-create suites and the help-docs parity suite)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/domain/src/planning/schema.ts:310, packages/domain/src/planning/schema.ts:446, packages/app/src/services/task-create-ops.ts:250 |
| R2 | MET | apps/cli/src/commands/task/update.ts:119, apps/cli/src/commands/task/update.ts:203, packages/app/src/services/task-update-ops.ts:105 |
| R3 | MET | apps/cli/src/commands/task/show.ts:83, packages/domain/src/planning/schema.ts:100 |
| R4 | MET | plugins/sp/skills/spec-decomposition/references/decomposition.md:64, plugins/sp/skills/spur-dev/references/planning-workflow.md:226, plugins/sp/skills/spur-dev/references/dev-operations.md:339 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/builder/show-branches.test.ts tests/commands/task/batch-create.test.ts tests/commands/task/show.test.ts tests/commands/task/update.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/cli/src/commands/task/update.ts:119` | `spur task create` has no `--complexity`; a single-created task defaults to normal until updated (R1 only asks for frontmatter and batch items) | Add the flag to create only if planning starts needing it |
| P4 | `apps/cli/src/commands/task/show.ts:83` | Effective `complexity` / `complexityDefaulted` appear only on full `show --json`; `--summary` and `--sections` omit them | Extend the siblings to summary if a consumer asks |

### References

- Feature: B22

### History

- 2026-12-28T22:42:33.011Z todo → wip (system)
- 2026-12-28T22:51:58.629Z wip → testing (system)
- 2026-12-28T22:51:59.615Z testing → done (system)

