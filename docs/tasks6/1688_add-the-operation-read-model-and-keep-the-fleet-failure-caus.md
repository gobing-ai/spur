---
schema_version: 1
name: Add the operation read model and keep the fleet failure cause
status: todo
template: feature-impl
created_at: 2026-12-23T00:31:53.439Z
updated_at: "2026-12-23T00:48:09.687Z"
feature_id: E722
priority: P2
tags:
  - operations
  - observability
estimate_hours: 6

dependencies: ["1685", "1686"]
---

## 1688. Add the operation read model and keep the fleet failure cause

### Background

No API returns an operation, its work state or its failure cause. `AgentTraceService` walks run lineage only (`packages/app/src/services/agent-trace-service.ts:73`), and fleet execution replaces the member's error with a generic message and drops its stderr tail (`packages/app/src/workflow/fleet-work-item.ts:524`). The member run's own `action_runs` row does keep the error and redacted stderr tail, but no view reads it.

Depends on G85 tasks 1685 and 1686: both pilots must pass before this starts.

**Refine corrections (2026-12-22)**

- Claim: the cause of a failed fleet step is lost unless it is stored on the work-item result. Reality: a supervised member run writes its own failed `action_runs` row with `error` and a redacted `stderrTail`; all six fleet failures since 2026-12-13 have one. Resolution: read it there. The change to `executeFleetWorkItem` is dropped; the title still says "keep", and the CLI cannot rename a task.
- Claim: adding `cause` to the projected result would reach the reader. Reality: the dispatching side builds the parent row from the A2A receipt (`fleetDispatchRow`, `agent-run.ts:2329`), so it would not. Resolution: same as above.
- Claim: failed action rows have no duration. Reality: all 400 failed rows have `duration_ms`; only running rows lack it. Resolution: Design corrected.
- Claim: the lineage walker shows stages. Reality: its nodes are runs only, and a host pipeline is one node. Resolution: each run node gains `steps` read from `action_runs`.
- Claim: the walker finds every run of an operation. Reality: it follows `coordination_runs.parent_run_id` only, so a pipeline started by a REST agent turn is not linked. Resolution: Design links runs by operation ID.
- Claim: `evaluateSpurOpDone` can be shown directly. Reality: it returns `done: false` for `stage.run`, for unknown operations and when its own read throws. Resolution: the first two bypass it; a thrown read is `not-recorded`.
- Claim: `turn` can copy the stored status. Reality: stored values are `exited`, `errored`, `paused`, `interrupted` and others. Resolution: Design has a mapping.
- Claim: `redactAndBound` gives at most 2,000 characters. Reality: it keeps the head and appends `…`, which can drop the end of a trace. Resolution: Design keeps both ends.
- Checked and correct: the agent-trace route passes no `refresh`, so it contacts no remote peer.

### Requirements

- [ ] R1. One service in `packages/app` returns the fields in `docs/design/operation-trace.md` §2 for one run's lineage and for a bounded list of operations in a time window.
- [ ] R2. Turn and Work are separate. Work uses `evaluateSpurOpDone` for `task.*` and `feature.*`, and the parent stage result for `stage.run`, with the unmet condition as detail. A failed evaluation is `not-recorded`, not `not-done`.
- [ ] R3. A failed step returns a `cause` of at most 2,000 characters with secrets redacted. The generic "Fleet work-item contract failed" text is never returned as the cause. Stored results and exit handling do not change.
- [ ] R4. The cause is read from the failed action of the member run, or of the step itself when it has no member run; then from the member's run record; then reported as absent.
- [ ] R5. Host, subprocess and fleet operations return the same shape. A host operation has no message ID.
- [ ] R6. Missing facts are returned as absent or `not-recorded`, never as success. A run without an operation identity gets no invented ID.
- [ ] R7. `GET /api/observability/agent-trace/:runId` returns the new fields. `GET /api/observability/a2a` returns at most 100 operations and a truncated flag only when `operations=1`; without it the response is unchanged.
- [ ] R8. Reads write nothing, contact no remote peer and return no prompt, message body or answer.

### Acceptance Criteria

- [ ] AC1 — A failed operation names its cause (req: R3)
- [ ] AC2 — Missing evidence is shown as missing (req: R6)
- [ ] AC3 — Reading an operation changes nothing (req: R8)

### Q&A

- **Store the cause or read it?** Read it. The member run already stores it redacted, so older failures work too and no write path changes.
- **What if the member run has no action row?** Use its run record, then report the cause as absent. This covers a turn that threw before its action was recorded.
- **Which actions become steps?** `agent.run` actions, plus any failed action. Listing every shell and gate action would bury the operations.
- **Is an index needed?** Not now: `runs` has about 4,000 rows. Measure the list query and record the result before proposing one.

### Design

Contract: `docs/design/operation-trace.md` §2–§5.

**Files:** new `packages/app/src/services/operation-trace-service.ts`; `packages/contracts/src/observability.ts`; `apps/server/src/modules/observability/index.ts`; `apps/server/src/modules/a2a/index.ts` (export only); `packages/app/src/services/spur-op.ts` (one result field).

- **Frozen names:** `OperationTraceService` with `trace(runId)` and `list({ since, until, limit })`; `OperationView` for the §2 fields; `TraceStep` for one action; schemas `operationViewSchema`, `traceStepSchema`, `agentTraceResponseSchema` and `operationListSchema`.
- **Lineage:** call `AgentTraceService.trace` and add to its nodes. Do not write a second walker or change its output, which the CLI also uses. Then add runs whose `$.operation.operationId` or `$.operation.parentOperationId` equals an ID in the tree and which are not in it yet, as children of the earliest run with that ID.
- **Steps:** each run node gets `steps` from its `action_runs`, in start order: `agent.run` actions and any failed action. A repeated stage is one step per attempt. `childRunIds` holds the runs whose `message_ids_json` contains the step's message ID.
- **Identity:** `runs.metadata_json.$.operation` first. Otherwise `inbox_messages.op` through the message ID, with the message ID as `operationId`, because A2A and GTD mint it that way. Return only the operation name and target from `op`; its payload contains the prompt.
- **Turn mapping:** `exited`, `completed`, `done` → `completed`; `errored`, `failed`, `interrupted` → `failed`; `running`, `pending` → `running`; `paused` → `input-required`; `cancelled` → `cancelled`; anything else → `not-recorded`.
- **Work:** `stage.run` uses its step: done and `ok` → `done`; failed, running or paused → `not-done`; else `not-recorded`. Unknown operations are `not-recorded`. Everything else calls `evaluateSpurOpDone`, once per target per response. Its `catch` branch gains `unreadable: true`, which maps to `not-recorded`; A2A ignores the field.
- **Cause:** take `stderrTail`, else `error`, from the failed action named in R4. Pass it through `redactAndBound` with the server's secret values and no length limit, then keep the first 999 and last 1,000 characters joined by `…` when it is longer than 2,000. The run-record fallback uses the `stderr|` lines from `ctx.workflowService().inspectRunRecord`.
- **Message:** return `{ id, threadId, createdAt }`; task 1690 needs all three for its link. Host work returns `null`.
- **List:** runs with an operation identity plus inbox rows with an `op`, one row per `operationId`, newest first, `since <= start < until`. Normalize times before comparing. Read `limit + 1` to set `truncated`, and evaluate Work only for the rows returned.
- Export `buildOpDoneDeps` (`modules/a2a/index.ts:120`) instead of copying it.
- `GET /api/observability/a2a` rejects any `operations` value other than `1` with 400.
- Anti-patterns: no migration, no new route, no writes, no parsing of message bodies.
- Assumes from G85: `resolveOperationContext` and `$.operation` (1685), and the catalog IDs (1684). Leaves: the tree (1689), the list and links (1690).

### Plan

1. List the failure modes at the top of `apps/web/tests/operation-trace.heavy.test.ts` and add failing API cases against the real server and a seeded temporary project: cause missing, oversized, containing a secret or returned as the generic text; a thrown evaluation reported as not done; a REST turn's pipeline run missing from the tree; a prompt leaking through `op`; an ended turn reported as done; an old run given an ID or success; a host run with a message; a changed response without `operations=1`; any row changed by a read.
2. Register the test file with `bun scripts/spur-dev.ts test-lanes`.
3. Add the read model, its two queries and the `unreadable` field.
4. Extend the two routes and their contracts. Existing agent-trace and A2A summary tests must pass unchanged. Time the list query on a copy of the real database.
5. Run `bun run test:heavy`, then `bun run spur-check`. Mark the landed parts in `docs/design/operation-trace.md`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: E722

### History
