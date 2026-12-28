---
schema_version: 1
name: Route task design and require approval for important work
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.161Z
updated_at: "2026-12-28T22:26:27.451Z"
feature_id: B22
priority: P2
tags:
  - routing
  - pipeline
  - approval
estimate_hours: 8

dependencies: ["1736"]
---

## 1737. Route task design and require approval for important work

### Background

The task pipeline goes from precheck straight to coding, so important work can start from an unapproved design and nothing routes design to a strong model.

Implements:
- R5 — design tier follows scope
- R9 — design approval precedes important coding
- R10 — lower-priority designs proceed automatically

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E8 D1 L2 C1 R2 = 14; forced by risk, because it changes the main pipeline.

**Refine corrections (2026-12-28)**

- The transition at task-pipeline.yaml:982 runs the full precheck before coding. A missing Design must reach planning first. A rejected design also needs to bypass the completed-design shortcut. Run full validation after planning and bind approval to the reviewed digest.

### Requirements

- [ ] R1. Add a `design` state between `precheck` and `implement`, active only when the policy is enabled; run it at the task design tier, and skip it on initial entry when the task arrives with a completed Design.
- [ ] R2. Route the `system-design` stage of `idea-pipeline.yaml` at the feature design tier.
- [ ] R3. Add a `design-approval` state that pauses when the task's priority is in `design.approve` and no approval matches the current planning digest.
- [ ] R4. Do not let `profile=auto`, evidence or a model answer this gate; ask again when the design changes.
- [ ] R5. Continue without a pause for other priorities once the design passes `spur task check`.

### Acceptance Criteria

- [ ] AC1 — design tier follows scope (req: R1; R2)
- [ ] AC2 — design approval precedes important coding (req: R3; R4)
- [ ] AC3 — lower-priority designs proceed automatically (req: R5)

Focused checks: the `packages/app/tests/workflow/task-pipeline-*.test.ts` suites and `idea-pipeline-definition.test.ts`. A P1 run under `profile=auto` must still pause.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.3): two states in `config/workflows/task-pipeline.yaml`. The design state writes Design, Plan and complexity through `spur task update`. Approval is `.spur/run/<wbs>-design-approval.json`, bound with `computePlanningDigest` (`packages/app/src/services/task-readiness.ts`).

Reason: the digest already identifies the approved planning content.

Rejected: a frontmatter approval flag, because it stays set after the design changes.

Invariants: with no policy, the pipeline takes the same path as today; a rejected design returns to `design` with the feedback, bounded like the idea pipeline; shell and guard size caps (ADR-115) hold; `config/` is the source and bundled copies are generated.

After design completes, the coder pin is resolved with the recorded complexity.

Recheck 1736 routeStage and coder floor. On enabled dispatched runs keep initial safety checks, defer the final task check --precheck and definitive coder election until planning finishes. Use the task checker’s Design completeness rule. Route a missing or rejected Design to planner with scope task and carry rejection feedback through the idea workflow retry bound. Re-read complexity and run the full precheck before coding, including on the completed path. Keep approval independent of the Design skip. Bind the host decision to {wbs,digest} computed before the pause, re-read on resume and immediately before implement, atomically persist only matching explicit approval. Missing, malformed or stale records ask again. A rejection invalidates the record. Keep feature approval semantics and route only system-design with scope feature. Hand both design dispatches to 1740 and 1741.

### Plan

1. Exercise real transitions in packages/app/tests/workflow/task-pipeline-design.test.ts (new), including missing Design, completed P1, stale resume, rejection, exhausted retries, P2 and disabled policy. Assert zero coder starts before approval and the new complexity at first spawn. Check feature scope in idea-pipeline-definition.test.ts.
2. Write failing pipeline checks: P1 pauses, P2 continues, no policy keeps the current path, changed design asks again.
3. Add the states, guards and approval record.
4. Route `system-design` through `routeStage`.
5. Update the execution reference and the workflow design docs.
6. Run workflow validation, the pipeline suites and `bun run workflow-promotion-check`, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
