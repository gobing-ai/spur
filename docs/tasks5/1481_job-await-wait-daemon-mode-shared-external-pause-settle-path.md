---
schema_version: 1
name: job.await wait:daemon mode, shared external-pause settle path and manual-continue guard
status: todo
template: feature-impl
created_at: 2026-11-29T01:18:10.176Z
updated_at: "2026-11-29T01:18:10.262Z"
feature_id: D94
priority: P2
tags:
  - workflow
  - job.await
  - D94
estimate_hours: 8

---

## 1481. job.await wait:daemon mode, shared external-pause settle path and manual-continue guard

### Background

Implements: R1 — A daemon-wait job.await pauses the run without holding a worker; R3 — A succeeded job resumes the run with its outputs bound; R4 — A failed or expired job fails the paused run; R5 — A daemon poll and a manual continue never both resume; R6 — A manual continue never skips an unsettled external job; R7 — Worker polling stays the default and the no-daemon fallback.

Design authority: docs/design/external-jobs.md §6.1–6.4; ADR-155. Depends on D93 task 1478 (record, store, runner) landing first.

Key discovery fact: a skip-enter resume treats the pausing action as complete (engine README:960-965), so without a guard a bare `spur workflow continue` would skip an unsettled job.await and never bind its outputs.

### Requirements

- [ ] R1. `job.await` accepts `wait: 'worker' | 'daemon'` (default `worker`, D93 behaviour unchanged). With `daemon` it submits and records as D93, additionally storing `wait`, `status.argv` and the poll policy (outputs mapping keys only) in the record, enqueues `workflow.external-job.poll` `{runId, key, pollIndex: 0}` with `delay: intervalMs`, and returns `{ok: true, pause: true}`; re-entry with a non-terminal daemon record re-enqueues and pauses, never submits or polls inline.
- [ ] R2. `settleExternalPause(runId, {mode: 'once'|'wait'})` polls the recorded job and returns `pending | succeeded | failed | stale`: succeeded resumes via `continuePaused` with mapped outputs as resume vars; failed/deadline/missing output key marks the record terminal and calls `RunDao.failPausedRun(runId, reason)` (CAS `paused` → `failed` with `terminal_reason`); run not paused or record terminal returns `stale` without a status call.
- [ ] R3. `continuePaused` detects an external pause (`externalJobPauseAt`) before any resume or metadata write: `pending` refuses with the job's progress and mutates nothing; `spur workflow continue --wait` settles with `mode: 'wait'`.
- [ ] R4. Concurrent settle attempts resume at most once (`claimRunOwnership`); the loser reports already-claimed with no record or var change.

Out of scope: the serve handler and re-arm loop (next task); Board label; daemon liveness detection; D95.

### Acceptance Criteria

- [ ] AC1 — R1 — A daemon-wait job.await pauses the run without holding a worker
- [ ] AC2 — R3 — A succeeded job resumes the run with its outputs bound
- [ ] AC3 — R4 — A failed or expired job fails the paused run
- [ ] AC4 — R5 — A daemon poll and a manual continue never both resume
- [ ] AC5 — R6 — A manual continue never skips an unsettled external job
- [ ] AC6 — R7 — Worker polling stays the default and the no-daemon fallback

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: pause + one settle path (ADR-155). Rejected: rerun-enter on settle (pause cursor resumes after the action), in-daemon resume (blocks a queue slot). Frozen names: `external-job-settle.ts` (`settleExternalPause`, `externalJobPauseAt`), `RunDao.failPausedRun`, record fields `wait`, `status.argv`, `poll`. Anti-patterns: never skip-enter an external pause without settling; never persist output values.

### Plan

- [ ] Failure list first (pending refuse, failed CAS, deadline, missing output, stale, race) as test names
- [ ] `RunDao.failPausedRun` + DAO test
- [ ] `wait: daemon` branch in the runner + enqueue
- [ ] `settleExternalPause` + `externalJobPauseAt` + `continuePaused` guard + `--wait` flag
- [ ] `bun run spur-check`

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
