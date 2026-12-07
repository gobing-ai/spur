---
schema_version: 1
name: "Phase 3: Task-pipeline structured stage handoffs, automatic quota failover, inline MCP receipts, and A2A job handoff"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.433Z
updated_at: "2026-12-07T00:44:32.372Z"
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
---

## 1549. Phase 3: Task-pipeline structured stage handoffs, automatic quota failover, inline MCP receipts, and A2A job handoff

### Background

Feature G82 Phase 3B (ADR-160). `config/workflows/task-pipeline.yaml` passes stage state via ad-hoc `.spur/run/<wbs>-*.txt/.status` files, `sp_workflow_continue` (`apps/server/src/modules/mcp/tools-workflow.ts:79,132`) requires writing a temp receipt file path, quota exhaustion mid-pipeline has no automatic member failover, and `dev-job-dump`/`dev-job-continue` rely on manual Markdown/transcript handoffs. Unifying stage handoffs, inline MCP receipts, quota-aware A2A failover, and A2A job handoff hardens execution reliability. Depends on `1548`. Covers feature scenario R8.

**Refine corrections (2026-12-06):**
- Audited failure classification in tree and confirmed `packages/app/src/services/failure-classification.ts:59,120` already owns rate-limit and quota-exhaustion detection — Design explicitly reuses it instead of introducing a duplicate regex classifier.
- Pinned exact MCP tool handler location (`apps/server/src/modules/mcp/tools-workflow.ts:79,132`) and quota persistence seam (`apps/cli/src/agent-quota-persistence.ts`).

### Requirements

- [ ] R1. Emit typed Stage Handoff Artifacts (state, outcome, diffRef, filesChanged, summary, verdict, openQuestions) from task-pipeline agent.run stages and feed them directly into downstream stage inputs.
- [ ] R2. Extend sp_workflow_continue MCP tool in apps/server/src/modules/mcp/tools-workflow.ts to accept inline structured receipt JSON validated against the work-item receipt schema without requiring a temp file.
- [ ] R3. Classify quota_exhausted, rate_limited, and executor_unavailable as retriable-on-fallback failures in workflow dispatch and automatically fail over the paused stage in the same worktree lane to the next eligible A2A member while never auto-replaying outcome-unknown.
- [ ] R4. Upgrade /sp:dev-job-dump and /sp:dev-job-continue to emit and dispatch spur.handoff/v1 artifacts directly through A2aTaskService.

### Acceptance Criteria

- [ ] AC1 — Structured stage handoff artifacts, inline MCP receipt submission, and automatic quota failover harden task-pipeline (req: R1, R2, R3, R4)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
