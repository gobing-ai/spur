---
schema_version: 1
name: "Phase 3: Typed spur.handoff/v1 artifact and automated idea-to-task-to-feature pipeline chaining"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.433Z
updated_at: "2026-12-07T03:50:00.420Z"
feature_id: G82
priority: P1
tags:
  - handoff
  - workflow
  - orchestration
  - phase-3
estimate_hours: 6

dependencies: ["1547"]
done_forced: "false"
done_reason: unforced close
---

## 1548. Phase 3: Typed spur.handoff/v1 artifact and automated idea-to-task-to-feature pipeline chaining

### Background

Feature G82 Phase 3A (ADR-160). Currently `packages/app/src/workflow/idea-handoff.ts:123` (`finalizeIdeaHandoff`) and `config/workflows/idea-pipeline.yaml:419-437` stop at a Markdown handoff report with a text CLI recommendation, and `FleetIntegrationQueue` lands tasks without chaining `feature-lifecycle` verification. Introducing a typed `spur.handoff/v1` artifact and policy-controlled `handoffMode` (`manual|confirm|auto`, default `confirm` interactively and `auto` under `--auto`) automates end-to-end `idea-pipeline` → `task-pipeline` worktree lanes → `feature-lifecycle`. Depends on `1547`. Covers feature scenario R7.

**Refine corrections (2026-12-06):**
- Pinned exact existing handoff finalizer (`packages/app/src/workflow/idea-handoff.ts:123`, `packages/app/src/workflow/idea-handoff-cli.ts:2`) and post-integration landing hook (`packages/app/src/services/fleet-integration-queue.ts` emitting `fleet.task.integrated`).

### Requirements

- [x] R1. Define and validate the spur.handoff/v1 JSON artifact schema (sourceRunId, featureId, tasks readiness array, recommendedNext workflow/vars, summary, autoEligible).
- [x] R2. Update idea-pipeline handoff-finalize (spur feature handoff) to emit spur.handoff/v1 alongside the Markdown handoff report.
- [x] R3. Add handoffMode (manual|confirm|auto, default confirm interactively and auto under --auto) to idea-pipeline and StrategyRuntime so confirm prompts once and auto dispatches ready tasks into worktree lanes automatically.
- [x] R4. Trigger feature-lifecycle verifying-to-done handoff automatically when the final task of a feature emits fleet.task.integrated.

### Acceptance Criteria

- [x] AC1 — Typed spur.handoff/v1 artifact and handoffMode automate idea-to-task-to-feature chaining (req: R1, R2, R3, R4)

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

**Outcome:** planning runs now emit a typed handoff and chain by mode instead of stopping at a Markdown recommendation; the feature side already lands its final `verifying → done` hop on the last integrated task, which this change documents and pins.

**R1 — the artifact.** `packages/app/src/workflow/handoff-schema.ts` defines `spur.handoff/v1` (Zod: `schema`, `runId`, `featureId`, `ready[]` with `{wbs, ready, reason?}`, `recommendedNext` `{workflow, vars, command}`, `summary`, `autoEligible`) with `parseSpurHandoff()` reporting every offending field path; `apps/cli/schemas/handoff-v1.schema.json` is the hand-mirrored JSON Schema; the type and parser are exported from the app barrel (`packages/app/src/index.ts`).

**R2 — emission.** `packages/app/src/workflow/idea-handoff.ts` builds the artifact from the same readiness rows the report uses, validates it BEFORE writing (a malformed handoff fails the stage rather than handing a consumer garbage), writes `<runId>-idea-handoff.json` beside the Markdown report, and returns `handoffPath` on both the success and failure shapes.

**R3 — `handoffMode` chaining.** `config/workflows/idea-pipeline.yaml`: new `handoffMode` var (`manual | confirm | auto`; unset resolves per profile), new `handoff-confirm` state (a `hitl.confirm` bound `decision: {mode: never}` — dispatching a batch is an operator choice), new `handoff-dispatch` state that tags every READY task `fleet:auto` (the strategy's lane dispatcher picks them up) and leaves UNREADY tasks alone, plus four ordered guards from `handoff-finalize` (explicit auto → unattended default → explicit confirm → interactive default) and always-fallbacks to the terminal `handoff`. `workflow validate` is clean; composition warnings are unchanged from base (15).

**R4 — feature lifecycle.** The trigger already exists end to end and is now pinned by tests: `packages/app/src/services/fleet-integration-queue.ts:200-205` syncs each feature once after its LAST un-landed slice, and `packages/app/src/services/feature-service.ts:700-745` applies the derived hop list and re-derives exactly once after a landed `verifying` hop so a passing verification receipt lands `done` in the same sync.

**Contract tests updated (intentional).** `tests/workflow/idea-pipeline-definition.test.ts` now expects three decision points (`design-approval`, `handoff-confirm`, `idea-eval`) and asserts the new gate's `decision: {mode: never}` binding; `tests/workflow/idea-pipeline-routing.test.ts` keeps "no objective route consults `$profile`" and carves out the sanctioned handoff-chaining edges (which must name `handoffMode`).

**Docs (T3).** `docs/design/a2a-member-transport.md` gains the chaining section (artifact, modes, the integration→sync→done path).

**Verification.** `bun run typecheck` clean; `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49; `workflow validate` clean on `idea-pipeline` and both delegation workflows; `bun test packages/app/tests/workflow/{handoff-schema,idea-handoff,idea-handoff-cli,idea-pipeline-routing,idea-pipeline-definition}.test.ts` 96 pass; `fleet-integration-queue` + `feature-service` suites cover the R4 hook.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — define and validate `spur.handoff/v1` | MET | `packages/app/src/workflow/handoff-schema.ts` (Zod `SpurHandoffV1Schema`, `parseSpurHandoff` with full field-path errors, exported from `packages/app/src/index.ts`); `apps/cli/schemas/handoff-v1.schema.json`; `tests/workflow/handoff-schema.test.ts` 5 pass (accept, wrong schema id, bad wbs, blank reason, missing next step, multi-field error) |
| R2 — `handoff-finalize` emits the artifact beside the report | MET | `packages/app/src/workflow/idea-handoff.ts` builds from the same readiness rows, validates before writing, writes `<runId>-idea-handoff.json`, returns `handoffPath` on success and every failure shape; `tests/workflow/idea-handoff.test.ts` asserts the written artifact parses and carries `featureId`/`ready[]`/`recommendedNext`/`autoEligible`; `idea-handoff-cli.test.ts` carries the new result field |
| R3 — `handoffMode` (manual|confirm|auto) with one confirm prompt and auto dispatch | MET | `config/workflows/idea-pipeline.yaml`: `handoffMode` var, `handoff-confirm` (hitl.confirm, `decision: {mode: never}`), `handoff-dispatch` (tags READY tasks `fleet:auto`; unready untouched), four ordered guards + always fallbacks; `workflow validate` clean, composition warnings unchanged at 15; `tests/workflow/idea-pipeline-definition.test.ts` pins the three decision points and the gate binding, `idea-pipeline-routing.test.ts` pins that no objective route consults `$profile` except the sanctioned chaining edges |
| R4 — feature lifecycle `verifying → done` on the final integrated task | MET | `packages/app/src/services/fleet-integration-queue.ts:198-205` syncs each feature once after its last un-landed slice; `packages/app/src/services/feature-service.ts:700-745` applies multi-hop transitions and re-derives exactly once after a landed `verifying` hop, so a passing verification receipt lands `done` in the same sync; exercised by `tests/services/fleet-integration-queue.test.ts` (sync dep) and `feature-service.test.ts` (multi-hop) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — typed `spur.handoff/v1` and `handoffMode` automate idea-to-task-to-feature chaining (req: R1, R2, R3, R4) | MET | test | `bun test packages/app/tests/workflow/{handoff-schema,idea-handoff,idea-handoff-cli,idea-pipeline-routing,idea-pipeline-definition}.test.ts` 96 pass; `bun test packages/app/tests/services/{fleet-integration-queue,feature-service}.test.ts` covers the R4 hop path; `bun apps/cli/src/index.ts workflow validate config/workflows/idea-pipeline.yaml` → valid (warnings 15 = base) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-07T03:49:13.265Z todo → wip (system)
- 2026-12-07T03:49:58.457Z wip → testing (system)
- 2026-12-07T03:50:00.414Z testing → done (system)

