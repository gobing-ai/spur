---
schema_version: 1
name: job.await wait:daemon mode, shared external-pause settle path and manual-continue guard
status: todo
template: feature-impl
created_at: 2026-11-29T01:18:10.176Z
updated_at: "2026-11-29T01:22:00.655Z"
feature_id: D94
priority: P2
tags:
  - workflow
  - job.await
  - D94
estimate_hours: 8

dependencies: ["1478"]
---

## 1481. job.await wait:daemon mode, shared external-pause settle path and manual-continue guard

### Background

Implements: R1 — A daemon-wait job.await pauses the run without holding a worker; R3 — A succeeded job resumes the run with its outputs bound; R4 — A failed or expired job fails the paused run; R5 — A daemon poll and a manual continue never both resume; R6 — A manual continue never skips an unsettled external job; R7 — Worker polling stays the default and the no-daemon fallback.

Design authority: docs/design/external-jobs.md §6.1–6.4; ADR-155. Depends on D93 task 1478 (record, store, runner) landing first.

Key discovery fact: a skip-enter resume treats the pausing action as complete (engine README:960-965), so without a guard a bare `spur workflow continue` would skip an unsettled job.await and never bind its outputs.

**Refine corrections (2026-11-28)**
- `operatorPauseAt` cited at workflow-resume-ops.ts:349 → that line is the call site; definition is host-executor.ts:95 → Design re-pointed.
- `ContinuePausedOptions` location unstated → workflow-service.ts:627; existing `--async` (continue.ts:72) makes `--wait`+`--async` contradictory → Design states rejection.
- Concurrency unrecorded → worktree sp/runall-d93-b1314f stages D93 → Design: start after D93 merges.

### Requirements

- [ ] R1. `job.await` accepts `wait: 'worker' | 'daemon'` (default `worker`; D93 behaviour unchanged, validator rejects other values). With `daemon` it submits and records as D93, additionally storing `wait`, `status.argv`, `poll` (policy + output *keys*) and `statusFailures: 0`, enqueues `workflow.external-job.poll` `{runId, key, pollIndex: 0}` with `delay: intervalMs` via `createJobQueue`, and returns `{ok: true, pause: true}`. Re-entry with a non-terminal daemon record re-enqueues one poll and pauses; it never submits or polls inline.
- [ ] R2. `settleExternalPause` polls the recorded job once (or until terminal in `wait` mode) and returns `pending | succeeded | failed | stale`: succeeded → record terminal, then `resume(runId, mappedOutputs)`; failed, deadline (`submittedAt + deadlineMs`) or a missing mapped output key → record terminal + `RunDao.failPausedRun(runId, reason)`; three consecutive status-command failures → failed; run not `paused` or record terminal → `stale` with no status call.
- [ ] R3. `continuePaused` checks `externalJobPauseAt` before any answer resolution, drift consent or metadata write: `pending` throws a `ValidationError` naming the job id, provider and progress, with the run, record-state fields and vars unchanged except `lastPolledAt/progress/message`; `--wait` settles with `mode: 'wait'` honouring `signal`.
- [ ] R4. Two concurrent settles of a succeeded job resume at most once (`claimRunOwnership`); the loser surfaces `WorkflowResumeError` as "already claimed" and does not run `resume` side effects twice.

Out of scope: the serve handler, re-arm delay and child-process resumer (1482); Board/progress label (1482); daemon liveness detection (excluded); resource admission (D95); any engine change.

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

#### Q&A entry — 2026-11-29T01:19:33.912Z

- **Q: Why not rerun-enter the action on settle?** Closed: a pause cursor resumes after the action (engine `state-machine.js` enterOffset = `nextAction`), so rerun would not re-execute it.
- **Q: Auto-select daemon mode when serve is up?** Closed: excluded; no serve liveness signal exists.
- **Q: How does manual continue avoid skipping?** Closed: `externalJobPauseAt` guard routes it through `settleExternalPause`.

### Design

**WHAT/WHY.** Releasing the worker means `job.await` must end its execution and pause. But a skip-enter resume treats the pausing action as complete (engine `README.md:960-965`), so every resume of that pause has to go through one settle function. That function either binds the outputs (resume vars) or fails the run. It must never skip the action silently (ADR-155).

**Frozen names.**
- Option `wait: 'worker' | 'daemon'` on `job.await` (default `worker`).
- Record additions (on D93's `externalJobRecordSchema`, all optional so worker records stay valid): `wait`, `status: {argv: string[]}`, `poll: {intervalMs, backoff, maxIntervalMs, deadlineMs, commandTimeoutMs, outputKeys: Record<runVar, outputKey>}`, `statusFailures: number`.
- Queue kind constant `EXTERNAL_JOB_POLL_JOB = 'workflow.external-job.poll'`, payload `{runId, key, pollIndex}` — in `packages/app/src/workflow/external-job-settle.ts`.
- `settleExternalPause(deps, runId, {mode: 'once' | 'wait', signal?}) → Promise<{outcome: 'pending' | 'succeeded' | 'failed' | 'stale', key?, message?}>`, where deps = `{getDb, processExecutor, secretValues, resume: (runId, vars) => Promise<unknown>, clock?}`. `resume` is injected so the daemon can pass a child-process resumer (1482) and manual continue can pass the in-process one.
- `externalJobPauseAt(workflow, snapshot) → {node, key} | null`: the action at `snapshot.data.actionResume.nextAction - 1` of the current state/node is `job.await` with `wait: 'daemon'`. It mirrors `operatorPauseAt` (defined `packages/app/src/workflow/host-executor.ts:95`, which reads the same `nextAction - 1` cursor at :105; called from `workflow-resume-ops.ts:349`).
- `RunDao.failPausedRun(runId, reason): Promise<boolean>`: `UPDATE runs SET status='failed', completed_at, updated_at, terminal_reason=?reason WHERE id=? AND status='paused'`. It returns the changed row count > 0, using the same SQL style as `cancelRun` (`packages/domain/src/dao/run-dao.ts:315`).
- CLI: `spur workflow continue --wait` → `ContinuePausedOptions.externalWait: true` (interface at `packages/app/src/services/workflow-service.ts:627`; `--async` already exists at `apps/cli/src/commands/workflow/continue.ts:72`, so `--wait` + `--async` is rejected as contradictory).

**Primary file targets.** `packages/app/src/workflow/actions/job-await.ts` (daemon branch), `packages/app/src/workflow/external-job-settle.ts` (new), `packages/app/src/services/workflow-resume-ops.ts` (guard at the top of `continuePaused`, before `resolveResumeAnswerVars` at :161), `packages/domain/src/dao/run-dao.ts`, `apps/cli/src/commands/workflow/continue.ts` (flag), plus a contracts schema addition.

**Resume vars.** On success, `continuePaused(runId, {externalOutputs: {var: value}})` merges into `resumeVars` the same way the HITL answer does (`workflow-resume-ops.ts:238`; the engine merges `options.vars` over the snapshot, `ts-dual-workflow-engine/dist/service.js:206`).

**Anti-patterns.**
- Do not resume an external pause without settling it.
- Do not use rerun-enter: the pause cursor resumes after the action.
- Do not persist output values in the record.
- Do not drive polling by throwing: that would burn queue `maxRetries`.
- Do not auto-pick `daemon` based on liveness.

**Concurrency.** Worktree `sp/runall-d93-b1314f` (`git worktree list`) is staged to run D93 (1478–1480), which creates `job-await.ts` and the record schema this task extends. Start 1481 only after D93 merges to main; never in parallel with it.

**Handoff.** 1482 consumes `EXTERNAL_JOB_POLL_JOB`, `settleExternalPause` with a child-process `resume`, the `poll` policy and `statusFailures`. The progress label in 1482 reads `wait` from the record.

### Plan

- [ ] Failure list first in `packages/app/tests/workflow/external-job-settle.test.ts`: pending → refuse no-mutate, succeeded → resume vars, failed → CAS, deadline, missing output key, 3× status failure, stale (run not paused / record terminal), race (R2–R4)
- [ ] `RunDao.failPausedRun` + in-memory SQLite test (paused → failed; running/terminal untouched) (R2)
- [ ] Daemon branch in `JobAwaitActionRunner` + enqueue + validator `wait` enum (R1)
- [ ] `settleExternalPause` + `externalJobPauseAt` (R2)
- [ ] `continuePaused` guard + `externalOutputs` merge + CLI `--wait` in `apps/cli/tests/commands/workflow/continue.test.ts` (R3)
- [ ] Race test: two `settleExternalPause` calls on one succeeded run → one resume (R4)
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
