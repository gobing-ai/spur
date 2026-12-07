---
schema_version: 1
name: "Phase 2: Structured A2A DataPart artifacts, Agent Card skill matching, SSE, and INPUT_REQUIRED HITL bridge"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.432Z
updated_at: "2026-12-07T00:43:52.938Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - artifacts
  - hitl
  - phase-2
estimate_hours: 7

dependencies: ["1546"]
---

## 1547. Phase 2: Structured A2A DataPart artifacts, Agent Card skill matching, SSE, and INPUT_REQUIRED HITL bridge

### Background

Feature G82 Phase 2B (ADR-160). Today A2A returns a single joined text reply, `delegate-upstream-fix.yaml` and `delegate-install-sync.yaml` scrape `spur message inbox` with `grep -m1 '^WBS: '`, member routing ignores Agent Card `skills`, and `TASK_STATE_INPUT_REQUIRED` is hard-mapped to `failed` and immediately canceled (`packages/app/src/services/a2a-member-transport.ts:119`, `packages/app/src/services/a2a-task-mapping.ts:186`). Completing structured `DataPart` artifacts, optional SSE streaming, card skill matching, and `INPUT_REQUIRED` HITL bridging finishes the A2A v1.0 protocol layer. Depends on `1546`. Covers feature scenarios R5 and R6.

**Refine corrections (2026-12-06):**
- Verified exact `TASK_STATE_INPUT_REQUIRED` cancellation/failure sites in `packages/app/src/services/a2a-member-transport.ts:119` and `packages/app/src/services/a2a-task-mapping.ts:186`, and exact bash inbox-scraping lines in `config/workflows/delegate-upstream-fix.yaml:92-124`.
- Verified inbound A2A projection lives in `apps/server/src/modules/a2a/projection.ts` + `packages/app/src/services/a2a-task-service.ts:529-555`.

### Requirements

- [ ] R1. Support persisting and returning typed JSON DataPart artifacts on A2ATask in A2aTaskService and apps/server/src/modules/a2a.
- [ ] R2. Add optional A2A SSE task-status subscription in the native client with automatic fallback to bounded polling when the remote card does not advertise streaming.
- [ ] R3. Enable dynamic member resolution to match cached Agent Card skills and capabilities.extensions alongside declared roles.
- [ ] R4. Bridge TASK_STATE_INPUT_REQUIRED in workflow agent.run to workflow HITL escalation and resume the same A2A taskId and contextId with the operator or decision-catalog answer.
- [ ] R5. Migrate config/workflows/delegate-upstream-fix.yaml and delegate-install-sync.yaml to consume typed DataPart artifacts instead of bash spur message inbox and grep scraping.

### Acceptance Criteria

- [ ] AC1 — Typed A2A DataPart artifacts and Agent Card skill matching eliminate inbox scraping in delegation workflows (req: R1, R2, R3, R5)
- [ ] AC2 — Remote TASK_STATE_INPUT_REQUIRED bridges to workflow HITL escalation instead of cancelling (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Extend `A2ATask` and `A2aTaskService` with typed JSON `DataPart` artifacts, optional SSE subscription, card skill matching, and non-destructive `TASK_STATE_INPUT_REQUIRED` HITL bridging.

**Key contracts & files (tree-verified 2026-12-06):**
- **Typed `DataPart` artifacts (`packages/app/src/services/a2a-task-mapping.ts`, `a2a-task-service.ts`, `apps/server/src/modules/a2a/projection.ts`):**
  - Extend `A2APart` to support `{ type: 'data', data: Record<string, unknown>, mediaType?: string }` alongside `{ text }`.
  - Persist structured artifacts under `.spur/run/<runId>/artifacts/<artifactId>.json`, link them via `coordination_runs.artifact_refs_json`, and project them onto `A2ATask.artifacts`.
  - Return `artifacts` directly on `A2aTaskOutcome` so workflow stages read typed JSON without querying the inbox.
- **Optional SSE status subscription (`a2a-member-transport.ts`):**
  - When the remote Agent Card advertises `capabilities.streaming === true`, subscribe via `POST /tasks/<id>:subscribe` (SSE `text/event-stream`) with automatic fallback to bounded `GET /tasks/<id>` polling on unsupported/disconnect.
- **Agent Card skill matching (`packages/app/src/services/fleet-service.ts`, `workflow/fleet-dispatch.ts`):**
  - Allow stage/dispatch `role` or `skill` selectors to match cached remote/local Agent Card `skills[].id` / `skills[].tags` in addition to static `member.role`, while still enforcing `urn:spur:write-fencing:v1` before enqueueing mutating work.
- **`TASK_STATE_INPUT_REQUIRED` HITL bridge (`a2a-task-mapping.ts:186`, `a2a-member-transport.ts:119`, `packages/app/src/workflow/actions/agent-run.ts`):**
  - Stop mapping `TASK_STATE_INPUT_REQUIRED` to `failed` + `cancel: true`. Instead return a non-terminal `input-required` outcome carrying `{ taskId, contextId, prompt }`.
  - In `agent.run`, bridge `input-required` to the existing workflow pause/escalation path (`hitl.input` / decision catalog); on resume, send the answer back to the **same** `taskId`/`contextId` via `message:send` and await terminal completion.
- **Delegation workflows (`config/workflows/delegate-upstream-fix.yaml:92-124`, `config/workflows/delegate-install-sync.yaml`):**
  - Replace the 4-step `spur message inbox` / `spur message show` / `grep '^WBS: '` shell blocks with reading the structured `spur.delegation-result/v1` artifact (`{ wbs, remoteBranch? }`) emitted by the completed A2A turn.

**Invariants:** Write-fencing admission (`urn:spur:write-fencing:v1`) remains pre-enqueue fail-closed; `TASK_STATE_AUTH_REQUIRED` still fails closed without leaking credentials; `outcome-unknown` never auto-resends.

### Plan

1. Extend `A2APart`/`A2ATask` in `packages/app/src/services/a2a-task-mapping.ts`, persist/project `DataPart` artifacts in `a2a-task-service.ts` and `apps/server/src/modules/a2a/projection.ts`.
2. Add optional SSE subscription with poll fallback in `a2a-member-transport.ts` and Agent Card skill matching in member resolution.
3. Replace `TASK_STATE_INPUT_REQUIRED` hard-cancel in `a2a-member-transport.ts:119` and `a2a-task-mapping.ts:186` with a non-terminal `input-required` outcome bridged to workflow HITL pause/resume on the same `taskId`/`contextId`.
4. Migrate `config/workflows/delegate-upstream-fix.yaml` and `config/workflows/delegate-install-sync.yaml` off bash inbox scraping to structured `DataPart` artifact reads, then run `bun run --filter @gobing-ai/spur build:bundle`.
5. Add unit/integration tests for `DataPart` round-trip, SSE + poll fallback, skill matching, `INPUT_REQUIRED` pause/resume, and delegation workflows; run `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
