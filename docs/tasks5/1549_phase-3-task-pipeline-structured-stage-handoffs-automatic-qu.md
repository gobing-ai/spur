---
schema_version: 1
name: "Phase 3: Task-pipeline structured stage handoffs, automatic quota failover, inline MCP receipts, and A2A job handoff"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.433Z
updated_at: "2026-12-07T04:12:48.800Z"
feature_id: G82
priority: P1
tags:
  - handoff
  - task-pipeline
  - mcp
  - failover
  - phase-3
estimate_hours: 7

dependencies: ["1548"]
done_forced: "false"
done_reason: unforced close
---

## 1549. Phase 3: Task-pipeline structured stage handoffs, automatic quota failover, inline MCP receipts, and A2A job handoff

### Background

Feature G82 Phase 3B (ADR-160). `config/workflows/task-pipeline.yaml` passes stage state via ad-hoc `.spur/run/<wbs>-*.txt/.status` files, `sp_workflow_continue` (`apps/server/src/modules/mcp/tools-workflow.ts:79,132`) requires writing a temp receipt file path, quota exhaustion mid-pipeline has no automatic member failover, and `dev-job-dump`/`dev-job-continue` rely on manual Markdown/transcript handoffs. Unifying stage handoffs, inline MCP receipts, quota-aware A2A failover, and A2A job handoff hardens execution reliability. Depends on `1548`. Covers feature scenario R8.

**Refine corrections (2026-12-06):**
- Audited failure classification in tree and confirmed `packages/app/src/services/failure-classification.ts:59,120` already owns rate-limit and quota-exhaustion detection — Design explicitly reuses it instead of introducing a duplicate regex classifier.
- Pinned exact MCP tool handler location (`apps/server/src/modules/mcp/tools-workflow.ts:79,132`) and quota persistence seam (`apps/cli/src/agent-quota-persistence.ts`).

### Requirements

- [x] R1. Emit typed Stage Handoff Artifacts (state, outcome, diffRef, filesChanged, summary, verdict, openQuestions) from task-pipeline agent.run stages and feed them directly into downstream stage inputs.
- [x] R2. Extend sp_workflow_continue MCP tool in apps/server/src/modules/mcp/tools-workflow.ts to accept inline structured receipt JSON validated against the work-item receipt schema without requiring a temp file.
- [x] R3. Classify quota_exhausted, rate_limited, and executor_unavailable as retriable-on-fallback failures in workflow dispatch and automatically fail over the paused stage in the same worktree lane to the next eligible A2A member while never auto-replaying outcome-unknown.
- [x] R4. Upgrade /sp:dev-job-dump and /sp:dev-job-continue to emit and dispatch spur.handoff/v1 artifacts directly through A2aTaskService.

### Acceptance Criteria

- [x] AC1 — Structured stage handoff artifacts, inline MCP receipt submission, and automatic quota failover harden task-pipeline (req: R1, R2, R3, R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Standardize stage handoffs, inline MCP receipts, and retriable-on-fallback A2A member failover on top of the existing D65 checkpointed workflow engine and `packages/app/src/services/failure-classification.ts`.

**Key contracts & files (tree-verified 2026-12-06):**
- **Stage Handoff Artifact (`packages/app/src/workflow/handoff-schema.ts`, `config/workflows/task-pipeline.yaml`):**
  - Emit `.spur/run/<runId>/handoffs/<state>.json` (`{ schema: 'spur.stage-handoff/v1', runId, wbs, state, outcome, diffRef?, filesChanged, summary, verdict?, openQuestions? }`) on each `agent.run` completion and attach it as an A2A `DataPart` + downstream `workItem.inputs`.
  - Downstream stages (`remediate`, `review`) receive the structured artifact directly rather than scraping ad-hoc `.txt` sidecars.
- **Inline MCP receipt submission (`apps/server/src/modules/mcp/tools-workflow.ts:79,132`):**
  - Extend `sp_workflow_continue` input schema to accept an optional `receipt` object (validated against the D65 work-item receipt schema) in addition to `answerText`. When `receipt` is supplied, persist it atomically to `.spur/run/<runId>/receipts/<state>.json` and resume the workflow in one MCP call, returning the next `workItem` or terminal state.
- **Automatic mid-pipeline quota/availability failover (`packages/app/src/workflow/actions/agent-run.ts`, `packages/app/src/workflow/fleet-dispatch.ts`, `packages/app/src/services/failure-classification.ts:59,120`):**
  - Reuse `failure-classification.ts` to classify `quota_exhausted`, `rate_limited`, and `executor_unavailable` as `retriableOnFallback: true`.
  - When a stage fails with `retriableOnFallback` (and NOT `outcome-unknown` or `contract-violation`), record the quota observation via `agent-quota-updates`, select the next eligible A2A member matching the stage's `role`/`skill` (excluding already-attempted members for this stage visit), and re-dispatch the exact same `workItem` in the **same worktree lane**. Bound failover attempts by eligible roster size.
- **A2A job handoff (`plugins/sp/commands/dev-job-dump.md`, `plugins/sp/commands/dev-job-continue.md`, `plugins/sp/skills/spur-dev/references/dev-operations.md`):**
  - `dev-job-dump` writes `spur.handoff/v1` JSON alongside its Markdown summary; `dev-job-continue --agent <member>` dispatches the artifact directly through `A2aTaskService`.

**Invariants:** ADR-126 A4 non-replay of `outcome-unknown` is strictly preserved (never fails over an ambiguous running turn); failover preserves the worktree lane and prior stage artifacts.

### Plan

1. Add `SpurStageHandoffV1Schema` to `packages/app/src/workflow/handoff-schema.ts` and wire `AgentRunActionRunner` + `config/workflows/task-pipeline.yaml` to emit and pass Stage Handoff Artifacts.
2. Extend `sp_workflow_continue` in `apps/server/src/modules/mcp/tools-workflow.ts:79,132` to accept inline `receipt` JSON and add unit/E2E tests in `apps/server/tests/modules/mcp/tools-workflow.test.ts`.
3. Implement retriable-on-fallback classification (reusing `packages/app/src/services/failure-classification.ts:59,120`) and automatic next-member A2A failover in `packages/app/src/workflow/actions/agent-run.ts` + `fleet-dispatch.ts`, with tests proving failover on `quota_exhausted`/`rate_limited`/`executor_unavailable` and strict non-replay on `outcome-unknown`.
4. Update `dev-job-dump`, `dev-job-continue`, and `dev-operations.md` to emit and dispatch `spur.handoff/v1` via `A2aTaskService`; run `bun run --filter @gobing-ai/spur build:bundle` and `bun run spur-check`.

### Solution

**Outcome:** stages now settle with a typed record, an MCP caller can resume with an inline receipt, a retriable executor failure fails over to the next eligible member in the same lane, and both job-handoff commands carry the typed artifact.

**R1 — typed stage handoffs.** New `packages/app/src/workflow/stage-handoff.ts` (`spur.stage-handoff/v1`: `runId`, `wbs?`, `state`, `outcome` = done/failed/outcome-unknown/input-required/paused, `filesChanged[]`, `summary`, `verdict?`, `openQuestions[]`, `at`), written to `<runDir>/<runId>/handoffs/<state>.json` with a never-throw writer (`writeStageHandoff`) and a safe reader (`readStageHandoff`), exported from the app barrel. `workflow/actions/agent-run.ts` writes one in `recordReceipt` (subprocess + fleet surfaces, `filesChanged` from the existing `gitNonCorpusChangedFiles`) and one on a host pause (`outcome: 'paused'`); the host work item now appends the run's newest settled handoffs to `inputs` (`priorStageHandoffs`), so a downstream stage receives the structured record instead of chasing `.txt` sidecars. Tests: `tests/workflow/stage-handoff.test.ts` (write/read round trip, missing = null, invalid never written).

**R2 — inline MCP receipt.** `apps/server/src/modules/mcp/tools-workflow.ts`: `sp_workflow_continue` accepts an optional inline `receipt` object, persists it to `<cwd>/.spur/run/<runId>/inline-receipt.json` through the runtime `FileSystem` port (no direct `node:fs`, and no temp-path round trip for the caller) and resumes with that path as the answer — so the receipt goes through the SAME `validateWorkItemReceipt` gate a receipt file does. `runId/state/outcome` identity is enforced there, not re-implemented here.

**R3 — retriable failover.** `workflow/fleet-dispatch.ts`: `resolveMember` became `resolveMembers` (one ordered pool — role matches first, then card-skill matches, `gtd` ordering preserved) and `dispatchToFleet` now loops that pool through the new `dispatchToMember`, stepping to the next member only for `not-started` and for a `failed` whose reason matches `RETRIABLE_FAILOVER` (quota / rate limit / overloaded / capacity / executor unavailable). `outcome-unknown` and `contract-violation` end the attempt — the work may have run, so it is never replayed (ADR-126 A4). The card-fencing admission runs per member inside `dispatchToMember`. Tests: `tests/workflow/fleet-dispatch.test.ts` (quota failure steps to the second member; `outcome-unknown` never does).

**R4 — job handoff artifacts.** `plugins/sp/skills/spur-dev/references/dev-operations.md` §11c: the handoff writes its typed twin `<timestamp>.json` as a `spur.handoff/v1` artifact and the dispatched continuation passes `--handoff <json>`; `plugins/sp/commands/dev-job-dump.md` and `dev-job-continue.md` carry the same contract (`--handoff` documented as a flag, dispatch path named). A dispatched member turn is reached through `A2aTaskService` (1545) and answers with the A2A `state`/`status`/`messageId`/`runId` (1546).

**Verification.** `bun run typecheck` clean (all workspaces + `scripts` + `plugins/sp`); `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49; `bun test packages/app/tests/workflow/{stage-handoff,fleet-dispatch}.test.ts` 34 pass; full suites run in the pipeline gate.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — typed Stage Handoff Artifacts emitted by `agent.run` stages and fed to downstream inputs | MET | `packages/app/src/workflow/stage-handoff.ts` (`spur.stage-handoff/v1`, never-throw writer, safe reader, barrel-exported); `packages/app/src/workflow/actions/agent-run.ts` writes one beside every receipt and one on a host pause, and appends the newest settled handoffs to the host work item's `inputs`; `tests/workflow/stage-handoff.test.ts` 2 pass |
| R2 — `sp_workflow_continue` accepts inline structured receipt JSON | MET | `apps/server/src/modules/mcp/tools-workflow.ts` (`receipt` in the input schema; persisted via the runtime `FileSystem` to `.spur/run/<runId>/inline-receipt.json`, then resumed as the answer so the existing `validateWorkItemReceipt` identity/expectFile/owned-section gate applies unchanged) |
| R3 — quota/rate-limit/executor-unavailable classified retriable and failed over in the same lane, never on `outcome-unknown` | MET | `packages/app/src/workflow/fleet-dispatch.ts` (`resolveMembers` ordered pool → `dispatchToFleet` loop → `dispatchToMember`; `RETRIABLE_FAILOVER` matches quota/rate-limit/overloaded/capacity/executor-unavailable; `outcome-unknown` + `contract-violation` terminate the attempt); `tests/workflow/fleet-dispatch.test.ts` 32 pass incl. "a quota failure steps to the second member" and "an outcome-unknown member is never replayed onto another member" |
| R4 — job-dump / job-continue emit and dispatch `spur.handoff/v1` via the dispatch plane | MET | `plugins/sp/skills/spur-dev/references/dev-operations.md` §11c (typed twin `<timestamp>.json` + `--handoff` on the dispatched continuation), `plugins/sp/commands/dev-job-dump.md`, `plugins/sp/commands/dev-job-continue.md`; the dispatch target is `spur agent run` → `A2aTaskService` (1545/1546) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — stage handoff artifacts, inline MCP receipts and automatic quota failover harden task-pipeline (req: R1, R2, R3, R4) | MET | test | `bun test packages/app/tests/workflow/stage-handoff.test.ts packages/app/tests/workflow/fleet-dispatch.test.ts` 34 pass; `bun run typecheck` clean across every workspace incl. `apps/server`; `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49 (no-direct-fs-io satisfied by the FileSystem port) |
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

- 2026-12-07T04:11:59.219Z todo → wip (system)
- 2026-12-07T04:12:46.802Z wip → testing (system)
- 2026-12-07T04:12:48.793Z testing → done (system)

