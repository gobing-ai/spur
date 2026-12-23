---
schema_version: 1
name: Add the operation read model and keep the fleet failure cause
status: todo
template: feature-impl
created_at: 2026-12-23T00:31:53.439Z
updated_at: "2026-12-23T00:32:04.932Z"
feature_id: E722
priority: P2
tags:
  - operations
  - observability
estimate_hours: 7

dependencies: ["1685", "1686"]
---

## 1688. Add the operation read model and keep the fleet failure cause

### Background

No API returns an operation, its work state or its failure cause. `AgentTraceService` walks run lineage only (`packages/app/src/services/agent-trace-service.ts:73`), and fleet execution replaces the member's error with a generic message and drops its stderr tail (`packages/app/src/workflow/fleet-work-item.ts:524`). A real failure caused by an unknown model name could only be explained by opening a log file.

Depends on G85 tasks 1685 and 1686: both pilots must pass before this starts.

### Requirements

- [ ] R1. One service in `packages/app` returns the fields in `docs/design/operation-trace.md` §2 for one run's lineage and for a bounded list of operations in a time window.
- [ ] R2. Turn and Work are separate. Work uses `evaluateSpurOpDone` for `task.*` and `feature.*`, and the parent stage result for `stage.run`, with the unmet condition as detail.
- [ ] R3. A failed fleet work item stores a `cause` of at most 2,000 characters with secrets redacted. Its existing error, outcome and exit handling do not change.
- [ ] R4. The cause is read from the stored value, then from the member's run record, then reported as absent.
- [ ] R5. Host, subprocess and fleet operations return the same shape. A host operation has no message ID.
- [ ] R6. Missing facts are returned as absent or `not-recorded`, never as success. A run without an operation identity gets no invented ID.
- [ ] R7. `GET /api/observability/agent-trace/:runId` returns the new fields. `GET /api/observability/a2a` returns at most 100 operations and a truncated flag only when `operations=1`; without it the response is unchanged.
- [ ] R8. Reads write nothing, contact no remote peer and return no prompt, message body or answer.

### Acceptance Criteria

- [ ] AC1 — A failed operation names its cause (req: R3)
- [ ] AC2 — Missing evidence is shown as missing (req: R6)
- [ ] AC3 — Reading an operation changes nothing (req: R8)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Contract: `docs/design/operation-trace.md` §2–§5.

- Build on `AgentTraceService` for lineage; do not write a second walker.
- Read identity from `runs.metadata_json.$.operation` (task 1685), then `inbox_messages.op`.
- `cause` goes into the projected result's `data` in `executeFleetWorkItem`: the member error plus `stderrTail`, through `redactAndBound` (`packages/app/src/observability/agent-execution.ts:449`). Check that the supervised member path also supplies `stderrTail`.
- Older runs use the existing `inspectRunRecord` (`packages/app/src/services/workflow-inspect-ops.ts:325`), which is already confined and redacted.
- Reuse `buildOpDoneDeps` (`apps/server/src/modules/a2a/index.ts:120`); export it instead of copying it. Evaluate each target once per response.
- Failed action rows have no duration, so use the coordination timestamps.
- Add Zod response schemas to `packages/contracts/src/observability.ts`.
- No migration. If the list query is slow on the real database, record the measurement before proposing an index.

### Plan

1. List the failure modes at the top of `apps/web/tests/operation-trace.heavy.test.ts` and add failing API cases against the real server and a seeded temporary project: cause missing, oversized or containing a secret; an ended turn reported as done; an old run given an ID or success; a host run with a message; a changed response without `operations=1`; any row changed by a read.
2. Keep `cause` in the fleet work-item result.
3. Add the read model and its two queries.
4. Extend the two routes and their contracts.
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
