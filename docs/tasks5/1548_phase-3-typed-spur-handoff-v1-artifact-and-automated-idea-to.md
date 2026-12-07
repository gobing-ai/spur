---
schema_version: 1
name: "Phase 3: Typed spur.handoff/v1 artifact and automated idea-to-task-to-feature pipeline chaining"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.433Z
updated_at: "2026-12-07T00:44:31.354Z"
feature_id: G82
priority: P1
tags:
  - handoff
  - workflow
  - orchestration
  - phase-3
estimate_hours: 6

dependencies: ["1547"]
---

## 1548. Phase 3: Typed spur.handoff/v1 artifact and automated idea-to-task-to-feature pipeline chaining

### Background

Feature G82 Phase 3A (ADR-160). Currently `packages/app/src/workflow/idea-handoff.ts:123` (`finalizeIdeaHandoff`) and `config/workflows/idea-pipeline.yaml:419-437` stop at a Markdown handoff report with a text CLI recommendation, and `FleetIntegrationQueue` lands tasks without chaining `feature-lifecycle` verification. Introducing a typed `spur.handoff/v1` artifact and policy-controlled `handoffMode` (`manual|confirm|auto`, default `confirm` interactively and `auto` under `--auto`) automates end-to-end `idea-pipeline` → `task-pipeline` worktree lanes → `feature-lifecycle`. Depends on `1547`. Covers feature scenario R7.

**Refine corrections (2026-12-06):**
- Pinned exact existing handoff finalizer (`packages/app/src/workflow/idea-handoff.ts:123`, `packages/app/src/workflow/idea-handoff-cli.ts:2`) and post-integration landing hook (`packages/app/src/services/fleet-integration-queue.ts` emitting `fleet.task.integrated`).

### Requirements

- [ ] R1. Define and validate the spur.handoff/v1 JSON artifact schema (sourceRunId, featureId, tasks readiness array, recommendedNext workflow/vars, summary, autoEligible).
- [ ] R2. Update idea-pipeline handoff-finalize (spur feature handoff) to emit spur.handoff/v1 alongside the Markdown handoff report.
- [ ] R3. Add handoffMode (manual|confirm|auto, default confirm interactively and auto under --auto) to idea-pipeline and StrategyRuntime so confirm prompts once and auto dispatches ready tasks into worktree lanes automatically.
- [ ] R4. Trigger feature-lifecycle verifying-to-done handoff automatically when the final task of a feature emits fleet.task.integrated.

### Acceptance Criteria

- [ ] AC1 — Typed spur.handoff/v1 artifact and handoffMode automate idea-to-task-to-feature chaining (req: R1, R2, R3, R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Define `spur.handoff/v1` as a strict Zod + JSON Schema artifact emitted by `finalizeIdeaHandoff` alongside the Markdown report, and drive automated chaining through the existing workflow engine (`hitl.confirm`) and `StrategyRuntime` / `FleetIntegrationQueue`.

**Key contracts & files (tree-verified 2026-12-06):**
- **Schema (`packages/app/src/workflow/handoff-schema.ts` + `apps/cli/schemas/handoff-v1.schema.json`):**
  ```ts
  interface SpurHandoffV1 {
      schema: 'spur.handoff/v1';
      sourceRunId: string;
      featureId?: string;
      tasks: Array<{ wbs: string; ready: boolean; reason?: string }>;
      recommendedNext: { workflow: string; vars: Record<string, string>; command: string };
      summary: string;
      autoEligible: boolean;
  }
  ```
- **Idea pipeline (`packages/app/src/workflow/idea-handoff.ts:123`, `config/workflows/idea-pipeline.yaml:419-485`):**
  - `finalizeIdeaHandoff` writes `.spur/run/<runId>-idea-handoff.json` (validated against `SpurHandoffV1Schema`) alongside `.spur/run/<runId>-idea-handoff.md`.
  - Add `handoffMode` var (`manual | confirm | auto`; default `confirm` when `profile !== 'auto'`, `auto` when `profile === 'auto'`).
  - `manual`: stop at `handoff` (existing behavior).
  - `confirm`: pause once at a `hitl.confirm` gate presenting the ready task list; `yes` enqueues ready tasks into `StrategyRuntime` / worktree lanes (or runs refine for unready tasks), `no` stops cleanly.
  - `auto`: when `autoEligible === true` (all tasks ready), automatically enqueue ready tasks into `StrategyRuntime` worktree lanes via `A2aTaskService`.
- **Feature-lifecycle auto-chaining (`packages/app/src/services/fleet-integration-queue.ts`):**
  - After emitting `fleet.task.integrated` and running feature sync, check whether all non-cancelled tasks linked to the task's `feature_id` are `done` and integrated. When true and `handoffMode !== 'manual'`, invoke `feature-lifecycle` `active → verifying → done` (respecting `feature check --strict --as done` guards).

**Rejected alternative:** Shelling `/sp:dev-runall` from bash inside `idea-pipeline.yaml` — loses typed lineage, bypasses `StrategyRuntime` admission fencing, and duplicates state.

**Invariants:** Unready tasks (`autoEligible: false`) never launch implementation automatically; they degrade cleanly to a `refine` recommendation. `feature check --strict --as done` remains fail-closed.

### Plan

1. Create `packages/app/src/workflow/handoff-schema.ts` (`SpurHandoffV1Schema`) and `apps/cli/schemas/handoff-v1.schema.json`.
2. Update `finalizeIdeaHandoff` (`packages/app/src/workflow/idea-handoff.ts:123`) to emit `.spur/run/<runId>-idea-handoff.json` alongside the Markdown report.
3. Add `handoffMode` (`manual|confirm|auto`) handling to `config/workflows/idea-pipeline.yaml` (and `plugins/sp/commands/dev-idea.md` / `sp-dev-idea` docs), then run `bun run --filter @gobing-ai/spur build:bundle`.
4. Add post-integration feature-completion check in `packages/app/src/services/fleet-integration-queue.ts` to auto-trigger `feature-lifecycle` (`verifying → done`) when the last feature task lands.
5. Add unit/integration tests for `SpurHandoffV1`, `manual`/`confirm`/`auto` modes, unready degradation, and final-task `feature-lifecycle` trigger; run `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
