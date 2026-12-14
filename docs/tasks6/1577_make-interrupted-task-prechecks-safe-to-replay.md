---
schema_version: 1
name: Make interrupted task prechecks safe to replay
status: done
template: standard
created_at: 2026-12-13T21:52:02.723Z
updated_at: "2026-12-14T05:42:30.968Z"

done_forced: "false"
done_reason: unforced close
feature_id: F52
---

## 1577. Make interrupted task prechecks safe to replay

### Background

Captured from the creation title: "Make interrupted task prechecks safe to replay".

### Requirements

- [x] R1. Let the engine rerun a task pipeline interrupted in precheck.
- [x] R2. Preserve the original route decision without duplicating the per-run route log entry when precheck is replayed.

### Acceptance Criteria

- [x] AC1 — A killed workflow worker can resume from a replayable precheck
- [x] AC2 — Replay preserves exactly one route record under the original run ID

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Authorize re-entry into the deterministic precheck only. Keep the original per-run route reason file, publish it atomically and deduplicate its audit entry by run ID and task. Leave the implementation and later states' existing resume policies intact.

### Plan

- [ ] Make the route audit idempotent and verify retry behavior.

### Solution

The task pipeline marks precheck replayable. The route writer retains the original decision and emits one ledger entry per run and WBS. The isolated MCP recovery pilot used the shipped route action, killed the background worker after the route receipt, and continued the same run to done.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `config/workflows/task-pipeline.yaml:218` precheck resumeRerun only; `packages/app/tests/workflow/replay-matrix.test.ts:101` no unsafe state gains replay — passed this run |
| R2 | MET | `packages/app/tests/workflow/task-pipeline-proportional-routing.test.ts:204` interrupted precheck rerun keeps one route record; `packages/app/tests/workflow/task-pipeline-proportional-routing.test.ts:217` per-run claims — passed this run |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC2 | MET | test | `packages/app/tests/workflow/task-pipeline-proportional-routing.test.ts:204` passed this run; pilot receipt routeEntries=1 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P1 | ac-row-dropped | — | 1 AC row(s) could not be parsed and were omitted from the verdict: AC1 (unrecognised evidence type "artifact"). Accepted evidence types: test, command, static-ref (aliases: static, doc, docs, documentation), manual-review, llm-judge, n/a. Accepted statuses: MET, PARTIAL, UNMET, N/A. |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-13T21:59:37.871Z backlog → todo (system)
- 2026-12-13T21:59:38.635Z todo → wip (system)
- 2026-12-13T22:01:31.755Z wip → testing (system)
- 2026-12-13T22:01:32.420Z testing → done (system)

