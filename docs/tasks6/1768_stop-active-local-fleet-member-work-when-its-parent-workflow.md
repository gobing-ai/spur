---
schema_version: 1
name: Stop active local Fleet member work when its parent workflow is cancelled
status: done
template: issue
created_at: 2027-01-02T08:28:48.686Z
updated_at: "2027-01-02T17:51:33.232Z"

done_forced: "false"
done_reason: unforced close
feature_id: G81
---

## 1768. Stop active local Fleet member work when its parent workflow is cancelled

### Background

During the Knowledge Kit 0604 verification on Spur 0.5.0, workflow cancel of 0e6990e6-7a2d-4668-8aa5-d9bdc7e976f8 reported killed at 00:08:37 Pacific. Member 0fb4d5e0-d435-49a3-a24d-7b2b295fe147 recorded further tool results at 00:09:45 and 00:09:50. Only explicitly stopping the reviewer aborted it. The workflow PID and the managed member belong to different process groups.

### Requirements

- [x] R1. When an operator cancels a running parent, stop its active local Fleet turns before releasing the workspace or report unconfirmed cancellation. Preserve unrelated turns and the long-lived member loop.
- [x] R2. Reject queued work for an already cancelled parent before it can invoke the executor. Preserve ordinary successful work and terminal cancellation semantics.

### Acceptance Criteria

- [x] AC1 — Given an executing Fleet turn and an unrelated turn, cancelling the parent aborts only its executing child and reports whether it settled before returning. (req: R1)
- [x] AC2 — Given an already cancelled parent, its queued member request settles without running an agent and the same member still processes later work. (req: R2)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing parent run ID and cancellation state, local member abort signal and coordination row lifetime. Cover both the nested member workflow and the direct runner path. Only the cancelling run may affect its children. Keep remote cancellation, existing worker PID semantics and external job behavior intact. Release the worktree after waiting for local work with a bounded deadline.

### Plan

1. [x] Reproduce active and queued cancellation with a real isolated database, parent run, Fleet item and controlled executor.
2. [x] Forward local member abort signals, report outstanding turns and protect worktree leases.
3. [x] Verify nested and direct member paths, unrelated requests, timeouts and the wire contract.

### Root Cause

`WorkflowRunOps.cancel` sent SIGTERM to the detached workflow group. A supervised Fleet member runs in its own group. The local keyed drain already watched a per-run cancellation marker, but workflow cancellation never requested it for child runs. The Fleet work-item branch also dropped the watcher’s abort signal. A cancelled parent could leave queued stages eligible for execution and another task could reclaim its worktree while a child was running.

### Solution

R1 / AC1. `packages/app/src/services/workflow-run-ops.ts:355` locates the parent's local inbox turns through `A2aTaskService.cancelLocalMembers`, reuses the bounded marker protocol and reports each acknowledgement separately from `killed`. `packages/app/src/services/agent-loop-service.ts:880`, `packages/app/src/workflow/fleet-work-item.ts:458` and `packages/app/src/services/workflow-member-runner.ts:118` pass the turn signal into both execution paths. A leased worktree stays unavailable while an unconfirmed child remains running (`packages/app/src/services/workflow-worktree-lease.ts:96`). CLI and HTTP responses expose `memberCancels` when applicable.

R2 / AC2. Check the durable parent cancellation after child registration and before dispatch, closing the queued-request race. A refused request settles without an agent invocation. The next independent turn on the same member can run. The design is documented in `docs/design/workflow-observability.md`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/workflow-run-ops.ts:355, packages/app/src/services/workflow-run-ops.ts:391, packages/app/src/services/a2a-task-service.ts:1379, packages/app/tests/services/workflow-worktree-lease.test.ts:165, packages/app/tests/services/a2a-task-service.test.ts:503 |
| R2 | MET | packages/app/src/workflow/fleet-work-item.ts:464, packages/app/tests/services/agent-loop-service.test.ts:1274 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Before the fix both 1768 cases in `packages/app/tests/services/agent-loop-service.test.ts` reproduced a finalized parent with the executor still running. The worktree test reproduced early reuse despite an unconfirmed stop. After the fix six targeted app files passed 100 cases and 344 assertions. CLI cancellation passed 5 cases and 18 assertions, including a real detached subprocess. Contract tests passed 10 cases and 24 assertions. The Fleet tests use a controlled executor and local SQLite. No live service or remote provider was used.

On the first full gate, the only failure was the unrelated Settings builder parity assertion (0ms of its source budget remained). Both parity tests passed immediately in isolation. The automatic recheck skipped the unchanged tree. Repeating the full `spur task gate 1768 run` with the original command passed 16,386 tests across 1,172 files, 82,288 assertions, zero failures and both post-check rules on the same tree `c1997320f3bef579f6dde297d29a3934c02e5a1b`. No tests, settings or timeouts were changed between gate runs. The host closed the local task under the autonomous repair request. This did not authorize publishing or a global installation.

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2027-01-02T08:33:07.708Z todo → wip (system)
- 2027-01-02T08:47:40.410Z wip → testing (system)
- 2027-01-02T08:47:45.775Z testing → done (system)
