---
schema_version: 1
name: Make interrupted task prechecks safe to replay
status: done
template: standard
created_at: 2026-12-13T21:52:02.723Z
updated_at: "2026-12-14T05:28:43.879Z"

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
| R1 | MET | The task-pipeline definition marks precheck replayable. The authenticated MCP recovery proof killed the registered worker and continued the same run to done. |
| R2 | MET | The proportional-routing shell regression passed after replaying with changed mode. The recovery proof inspected exactly one route entry. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | The recovery pilot recorded interrupted and then done for run 989486b4-f3fc-4ba3-a96d-31b2af662f4d. |
| AC2 | MET | test | The recovery pilot receipt records routeEntries=1. The proportional-routing regression confirms the original reason survives. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-13T21:59:37.871Z backlog → todo (system)
- 2026-12-13T21:59:38.635Z todo → wip (system)
- 2026-12-13T22:01:31.755Z wip → testing (system)
- 2026-12-13T22:01:32.420Z testing → done (system)

