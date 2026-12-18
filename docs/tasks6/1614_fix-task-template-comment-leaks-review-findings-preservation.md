---
schema_version: 1
name: Fix task template comment leaks, Review Findings preservation, and frontmatter alignment
status: done
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-18T03:46:38.187Z"
feature_id: F98
priority: P2
tags:
  - templates
  - planning
estimate_hours: 2.5

done_forced: "false"
done_reason: unforced close
---

## 1614. Fix task template comment leaks, Review Findings preservation, and frontmatter alignment

### Background

`extractTemplateBodies` (`packages/domain/src/planning/task-skeleton.ts:169-182`) leaks verbose HTML authoring comments from `config/templates/task/*.md` into created tasks instead of `SECTION_GUIDANCE`; `TaskCreateOps` drops `review.md`'s `#### Review Findings` table whenever `--feature` or batch `background` is passed; all 6 task templates declare `profile`/`type` instead of `template: <variant>` and contain inaccurate `spur task check` / `done` checkbox enforcement claims; and `config/templates/pipeline-eval/*.md` scenarios omit `(req: R<n>)`.

**Refine corrections (2026-12-17)**
- **Blocking test collision caught:** `apps/cli/tests/commands/task/create.test.ts:460-466,509-514` (`REQ_PLACEHOLDER`, `AC_PLACEHOLDER`, `DESIGN_PLACEHOLDER`, `PLAN_PLACEHOLDER`) and `apps/cli/tests/templates/ac-guidance-consistency.test.ts:1-109` (`BODY_ANCHOR = 'checked at close.'`, `EXPECTED_TAILS`, and byte-equality between `create.test.ts`'s `AC_PLACEHOLDER` and `standard.md`) directly collide with R1 (stripping HTML comments) and R3 (correcting template comments) → explicitly include coordinated updates to both test files in R3/Plan.
- CLI `--background` nuance → verified `apps/cli/src/commands/task/create.ts:21-42` has **no `--background` flag** (`input.background` enters `TaskCreateOps.resolveCandidateShape` via `batchCreate` at `task-create-ops.ts:454`). Guard against duplicate `#### Review Findings` when `input.background` already contains that heading.
- `TaskCheckService.runL3` reality → verified `task-check.ts:337-386` ONLY checks `L3.requirements-empty`, `L3.ac-empty`, `L3.required-section-placeholder` (`requirements-checkbox`, `ac-requirement-coverage`, `unchecked-checklist` are retired from `runL3`; write-time normalization lives in `task-section-normalizer.ts` and `--fix` repair in `structural-repair.ts`).
- `renderTaskTemplate` & `templateBodiesCache` → verified `renderTaskTemplate` (`task-skeleton.ts:214-229`) is exported in `packages/domain/src/index.ts:69` and unit-tested (`task-skeleton.test.ts:144-203`) — keep its signature intact. Note `apps/cli/src/commands/task/shared.ts:125` caches `templateBodiesCache` by `variant` only (not `(projectRoot, variant)`), so tests swapping templates must inject a fresh resolver.
- `pipeline-eval/*.md` scope → verified all 11 files (7 tuning, 3 holdout, `fixture-minimal.md`) have no exact-string assertions in tests; adding `(req: R<n>)` is notation hygiene enabling `isGherkinOnlyAc` (`task-section-normalizer.ts:29-44`).

### Requirements

- [x] R1. Update `extractTemplateBodies` in `packages/domain/src/planning/task-skeleton.ts:169-182` to strip HTML comments (`/<!--[\s\S]*?-->/g`) alongside `{{ ... }}` tokens so comment-only template sections resolve to empty and `buildTaskSkeleton` emits concise `SECTION_GUIDANCE` while literal scaffold sections (`review.md`'s `Background`/`Plan`/`Review`) remain intact; preserve exported `renderTaskTemplate` unchanged.
- [x] R2. Update `TaskCreateOps` (`packages/app/src/services/task-create-ops.ts:218-226`) so `review.md`'s `#### Review Findings` table is preserved when `--feature <id>` or batch `input.background` is supplied (unless `input.background` already contains `#### Review Findings`), and populate `taskBodies.References` with `- Feature: ${input.featureId}` for `feature-impl` when `input.featureId` is supplied.
- [x] R3. Align all 6 `config/templates/task/*.md` frontmatter blocks (`template: <variant>`, removing stale `profile`/`type`), rewrite their HTML guidance comments to accurately reflect write-time normalization (`task-section-normalizer.ts`) and `task-check.ts` L3 rules, update `apps/cli/tests/commands/task/create.test.ts:460-466` (to `SECTION_GUIDANCE`) and `apps/cli/tests/templates/ac-guidance-consistency.test.ts` cleanly, add `(req: R<n>)` to all 11 `config/templates/pipeline-eval/*.md` scenarios, and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Changing `config/tasks/section-matrix.yaml`, `TaskCheckService.runL3`, or `done-transition-guard.ts` enforcement semantics; deleting `renderTaskTemplate`.

### Acceptance Criteria

- [x] AC1 — Task creation strips HTML template comments and preserves Review Findings (req: R1, R2)
- [x] AC2 — Task template frontmatter and guidance comments match task-check behavior (req: R3)

### Q&A

- **Closed decision (1614-Q1):** Update `apps/cli/tests/commands/task/create.test.ts` and `apps/cli/tests/templates/ac-guidance-consistency.test.ts` in the same task so `create.test.ts` tracks `SECTION_GUIDANCE` (what `spur task create` actually emits after stripping template comments) while `ac-guidance-consistency.test.ts` verifies the updated accurate guidance across all 6 task templates.
- **Closed decision (1614-Q2):** Apply `(req: R<n>)` notation hygiene across all 11 `config/templates/pipeline-eval/*.md` fixtures (including the 3 holdouts and `fixture-minimal.md`).

### Design

- **WHAT / WHY / WHERE:** Eliminate leaked template authoring comments, preserve `review.md` structured tables under `--feature`/batch creation, and bring all task/eval templates into alignment with current `TaskCreateOps` and `TaskCheckService` contracts.
- **Frozen names & contracts:**
  - `extractTemplateBodies(raw: string)` (`packages/domain/src/planning/task-skeleton.ts:169-182`): `raw.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\{\s*\w+\s*\}\}/g, '').trim()`.
  - `TaskCreateOps.resolveCandidateShape` (`packages/app/src/services/task-create-ops.ts:218-226`): when `templateBackground` is non-empty (e.g., `review.md`'s `#### Review Findings`), append it after derived feature/batch background unless the existing background already includes `#### Review Findings`. When `variant === 'feature-impl' && input.featureId !== undefined`, set `taskBodies.References = `- Feature: ${input.featureId}`` (if not explicitly supplied).
  - `apps/cli/tests/commands/task/create.test.ts:460-466`: update `REQ/AC/DESIGN/PLAN_PLACEHOLDER` to match `<!-- ${SECTION_GUIDANCE[...]} -->`.
  - `apps/cli/tests/templates/ac-guidance-consistency.test.ts`: update `BODY_ANCHOR` / `EXPECTED_TAILS` to match the accurate `task-check.ts` wording, and reconcile the `create.test.ts` assertion against `SECTION_GUIDANCE['Acceptance Criteria']`.
- **Anti-patterns (do NOT implement):** Do NOT strip markdown tables or non-comment literal scaffold lines in `review.md`; do NOT remove `renderTaskTemplate`; do NOT edit `plugins/sp/skills/spur-dev/references/ac-style-guide.md` clauses checked by `ac-guidance-consistency.test.ts:94-103`.
- **Primary file targets:** `packages/domain/src/planning/task-skeleton.ts`, `packages/app/src/services/task-create-ops.ts`, `config/templates/task/{standard,feature-impl,issue,meta,review,brainstorm}.md`, `config/templates/pipeline-eval/*.md`, `packages/domain/tests/planning/task-skeleton.test.ts`, `packages/app/tests/services/task-create-ops.test.ts`, `apps/cli/tests/commands/task/create.test.ts`, `apps/cli/tests/templates/ac-guidance-consistency.test.ts`, `apps/cli/config/`.

### Plan

- [ ] R1: Add failing tests in `packages/domain/tests/planning/task-skeleton.test.ts` verifying `extractTemplateBodies` strips HTML comments while preserving literal scaffold bodies (`review.md`).
- [ ] R2: Add failing tests in `packages/app/tests/services/task-create-ops.test.ts` verifying `review` tasks preserve `#### Review Findings` with `--feature` and `batchCreate` `background` (without duplicating if already present), and `feature-impl` populates `### References`.
- [ ] R1/R2: Implement fixes in `task-skeleton.ts` and `task-create-ops.ts`.
- [ ] R3: Update all 6 `config/templates/task/*.md` frontmatter + guidance comments, all 11 `config/templates/pipeline-eval/*.md` scenario `(req: R<n>)` bindings, `apps/cli/tests/commands/task/create.test.ts:460-466`, and `apps/cli/tests/templates/ac-guidance-consistency.test.ts`.
- [ ] Rebuild `apps/cli/config/` via `build:bundle` and verify with `packages/domain/tests/planning/task-skeleton.test.ts`, `packages/app/tests/services/task-{create-ops,service}.test.ts`, `apps/cli/tests/commands/task/create.test.ts`, `apps/cli/tests/templates/ac-guidance-consistency.test.ts`, and `packages/app/tests/workflow/pipeline-eval.test.ts`.

### Solution

| File | Change |
| --- | --- |
| `packages/domain/src/planning/task-skeleton.ts:174-183` | `extractTemplateBodies` strips HTML comments (`/<!--[\s\S]*?-->/g`) with the `{{ … }}` placeholders, so comment-only template sections resolve empty and `buildTaskSkeleton` emits concise `SECTION_GUIDANCE`; literal scaffold (review's `#### Review Findings`, Plan checklist) survives. `renderTaskTemplate` untouched. |
| `packages/app/src/services/task-create-ops.ts:214-230` | `resolveCandidateShape` appends the variant's template Background (`#### Review Findings`) after any explicit/feature-derived background unless the background already carries that heading; a `feature-impl` task with a feature link gets `taskBodies.References = "- Feature: <id>"`. |
| `config/templates/task/*.md` (6 files) | Frontmatter `type`/`profile` replaced by `template: <variant>`; guidance comments rewritten to the actual write-time normalization (`task-section-normalizer.ts`) and `task-check.ts` L3 rules (`L3.requirements-empty`, `L3.ac-empty`, `L3.required-section-placeholder`); removed the dead `{{ FEATURE_ID }}` placeholder from `feature-impl.md` References. |
| `config/templates/pipeline-eval/*.md` (11 files) | Scenario titles carry explicit `(req: R<n>)` bindings. |
| `apps/cli/tests/commands/task/create.test.ts:460-468` | Placeholders now match the `SECTION_GUIDANCE` comments `spur task create` emits after comment stripping (sed-escaped). |
| `apps/cli/tests/templates/ac-guidance-consistency.test.ts:34-90` | `BODY_ANCHOR` retargeted to the new AC-comment body; the `AC_PLACEHOLDER` assertion now compares against `SECTION_GUIDANCE['Acceptance Criteria']`. |
| `apps/cli/tests/commands/task-ac-comment-consistency.test.ts:40-100` | `CORE_END` retargeted; fixture-copy check compares the escaped `AC_PLACEHOLDER` against `SECTION_GUIDANCE`. |
| `packages/domain/tests/planning/task-skeleton.test.ts:109-160` | Regression tests for comment stripping (comment-only → bare; literal scaffold preserved). |
| `packages/app/tests/services/task-create-ops.test.ts:120-185` | Regression tests for Review Findings preservation under `--feature` and batch background (no duplicate heading) and `feature-impl` References. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/domain/src/planning/task-skeleton.ts:169` strips authoring comments and tokens; domain tests at `packages/domain/tests/planning/task-skeleton.test.ts:109` and :137 passed; renderTaskTemplate tests passed. |
| R2 | MET | `packages/app/src/services/task-create-ops.ts:218` preserves literal review background; app tests `packages/app/tests/services/task-create-ops.test.ts:146`, :156, :173 passed (feature link, duplicate avoidance, References). CLI review task creation passed. |
| R3 | MET | Removed residual type from all six task template frontmatters; `apps/cli/tests/templates/ac-guidance-consistency.test.ts:70` failed prior to fix then passed. All six canonical template selectors, no legacy keys, bundled byte parity verified; 11 pipeline-eval fixtures contain 15 scenarios with req bindings. CLI template/guidance and create suite 47/47 passed; bundle:config exit 0. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | Task-skeleton domain suite 21/21 passed, task-create-ops review and feature-impl tests passed in app 86/86 run, CLI create tests passed. |
| AC2 | MET | test | CLI suite 47/47 passed, including six-template frontmatter regression and AC-guidance consistency; 11 fixture/15 requirement-binding check passed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — requirements R1–R3 and AC1–AC2 MET; no open P1–P3 findings.

| Priority | Dimension | Location | Finding | Disposition |
| --- | --- | --- | --- | --- |
| P4 | Correctness | `packages/app/src/services/task-create-ops.ts:222` | The duplicate guard is a literal `#### Review Findings` substring check, so a template whose Background boilerplate carries a different heading would still be appended twice. | Advisory — the guard is scoped to the one shipped template that carries that heading. |
| P4 | Maintainability | `apps/cli/tests/commands/task/create.test.ts:460-468` | The four sed-escaped `SECTION_GUIDANCE` placeholders are literal copies of domain guidance text, kept in sync by `ac-guidance-consistency.test.ts` (only the AC copy is asserted). | Advisory — pre-existing coupling, now one copy narrower than before. |

Residual risk: none material. Comment stripping is a plain non-greedy regex over template markdown (no nested-comment input), `renderTaskTemplate` is untouched, and the guidance rewrite only changes authoring comments.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-18T01:51:27.332Z todo → wip (system)
- 2026-12-18T01:52:25.838Z wip → testing (system)
- 2026-12-18T01:52:26.813Z testing → done (system)

