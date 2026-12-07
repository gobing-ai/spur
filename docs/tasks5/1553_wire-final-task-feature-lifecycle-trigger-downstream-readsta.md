---
schema_version: 1
name: Wire final-task feature-lifecycle trigger, downstream readStageHandoff inputs, and strict sp_workflow_continue schema
status: done
template: feature-impl
created_at: 2026-12-07T19:43:09.907Z
updated_at: "2026-12-07T20:33:46.828Z"
feature_id: G83
priority: P1
tags:
  - handoff
  - workflow
  - mcp
  - g82-followup
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1553. Wire final-task feature-lifecycle trigger, downstream readStageHandoff inputs, and strict sp_workflow_continue schema

### Background

Closes G82 post-release audit findings F3, F4, and F8. FleetIntegrationQueue only ran syncFeature without triggering feature-lifecycle verifying->done, readStageHandoff had zero production callers in AgentRunActionRunner, and sp_workflow_continue wrote unvalidated receipt objects to disk without additionalProperties: false. Covers G83 R2.

### Requirements

- [x] R1. Add an optional verifyFeature/completeFeature hook in FleetIntegrationQueue (wired from StrategyRuntime) triggered after the final task of a feature lands when all non-cancelled linked tasks are done.
- [x] R2. Call readStageHandoff in AgentRunActionRunner to inject settled predecessor stage handoff artifacts into downstream workItem.inputs.
- [x] R3. Enforce additionalProperties: false and strict receipt object validation in sp_workflow_continue (apps/server/src/modules/mcp/tools-workflow.ts) before writing inline-receipt.json.

### Acceptance Criteria

- [x] AC1 — Final-task feature-lifecycle auto-trigger, downstream stage handoff reads, and strict sp_workflow_continue schema are wired (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen approach: extend FleetIntegrationQueueDeps with optional completeFeature callback (invoked after syncFeature when no non-terminal sibling tasks remain for the feature), inject existing predecessor handoff JSON files into AgentRunActionRunner workItem.inputs via readStageHandoff, and validate inline receipt fields in tools-workflow.ts throwing InvalidArgumentsError before any disk write.

### Plan

1. Wire completeFeature hook in packages/app/src/services/fleet-integration-queue.ts and strategy-runtime.ts.
2. Wire readStageHandoff into packages/app/src/workflow/actions/agent-run.ts workItem.inputs.
3. Add strict receipt validation + additionalProperties: false to sp_workflow_continue in apps/server/src/modules/mcp/tools-workflow.ts.
4. Add targeted unit tests for all three seams.

### Solution

- Added `completeFeature` callback to `FleetIntegrationQueueDeps` (`packages/app/src/services/fleet-integration-queue.ts:60-66,200-210`) and wired it in `StrategyRuntime` (`packages/app/src/services/strategy-runtime.ts:407-412,1131-1139`) to fire once the final non-cancelled task of a feature lands.
- Updated `AgentRunActionRunner.priorStageHandoffs` (`packages/app/src/workflow/actions/agent-run.ts:615-637`) to validate predecessor handoff JSON files via `readStageHandoff` and pass repo-relative `.spur/run/<runId>/handoffs/<state>.json` paths into downstream `workItem.inputs`.
- Added `additionalProperties: false` and strict `receipt` field validation (`InvalidArgumentsError` before disk write) to `sp_workflow_continue` (`apps/server/src/modules/mcp/tools-workflow.ts:81-112,167-205`) with unit test in `apps/server/tests/modules/mcp/tools-workflow.test.ts`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/fleet-integration-queue.ts:60-66,200-210` and `packages/app/src/services/strategy-runtime.ts:407-412,1131-1139` wire `completeFeature` |
| R2 | MET | `packages/app/src/workflow/actions/agent-run.ts:615-637` validates predecessor handoff JSON via `readStageHandoff` |
| R3 | MET | `apps/server/src/modules/mcp/tools-workflow.ts:81-112,167-205` enforces `additionalProperties: false` and `InvalidArgumentsError` before disk write |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Final-task feature-lifecycle auto-trigger, downstream stage handoff reads, and strict sp_workflow_continue schema are wired | MET | test | `apps/server/tests/modules/mcp/tools-workflow.test.ts` (2 pass), `fleet-integration-queue.test.ts` (10 pass), `stage-handoff.test.ts` (2 pass), `bun run lint` + `typecheck` clean |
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

- 2026-12-07T19:51:30.053Z todo → wip (system)
- 2026-12-07T19:51:31.063Z wip → testing (system)
- 2026-12-07T20:33:46.637Z testing → done (system)

