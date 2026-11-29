---
schema_version: 1
name: job.await wait:daemon mode, shared external-pause settle path and manual-continue guard
status: done
template: feature-impl
created_at: 2026-11-29T01:18:10.176Z
updated_at: "2026-11-29T06:24:03.479Z"
feature_id: D94
priority: P2
tags:
  - workflow
  - job.await
  - D94
estimate_hours: 8

dependencies: ["1478"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. `job.await` accepts `wait: 'worker' | 'daemon'` (default `worker`; D93 behaviour unchanged, validator rejects other values). With `daemon` it submits and records as D93, additionally storing `wait`, `status.argv`, `poll` (policy + output *keys*) and `statusFailures: 0`, enqueues `workflow.external-job.poll` `{runId, key, pollIndex: 0}` with `delay: intervalMs` via `createJobQueue`, and returns `{ok: true, pause: true}`. Re-entry with a non-terminal daemon record re-enqueues one poll and pauses; it never submits or polls inline.
- [x] R2. `settleExternalPause` polls the recorded job once (or until terminal in `wait` mode) and returns `pending | succeeded | failed | stale`: succeeded → record terminal, then `resume(runId, mappedOutputs)`; failed, deadline (`submittedAt + deadlineMs`) or a missing mapped output key → record terminal + `RunDao.failPausedRun(runId, reason)`; three consecutive status-command failures → failed; run not `paused` or record terminal → `stale` with no status call.
- [x] R3. `continuePaused` checks `externalJobPauseAt` before any answer resolution, drift consent or metadata write: `pending` throws a `ValidationError` naming the job id, provider and progress, with the run, record-state fields and vars unchanged except `lastPolledAt/progress/message`; `--wait` settles with `mode: 'wait'` honouring `signal`.
- [x] R4. Two concurrent settles of a succeeded job resume at most once (`claimRunOwnership`); the loser surfaces `WorkflowResumeError` as "already claimed" and does not run `resume` side effects twice.

### Acceptance Criteria

- [x] AC1 — R1 — A daemon-wait job.await pauses the run without holding a worker
- [x] AC2 — R3 — A succeeded job resumes the run with its outputs bound
- [x] AC3 — R4 — A failed or expired job fails the paused run
- [x] AC4 — R5 — A daemon poll and a manual continue never both resume
- [x] AC5 — R6 — A manual continue never skips an unsettled external job
- [x] AC6 — R7 — Worker polling stays the default and the no-daemon fallback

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

**Change map**

- `packages/contracts/src/external-jobs.ts` — the record gains the daemon fields (all optional so a D93
  worker record stays valid): `wait`, `status: {argv}`, `poll: {intervalMs, backoff, maxIntervalMs,
  deadlineMs, commandTimeoutMs, outputKeys}`, `statusFailures`.
- `packages/domain/src/dao/run-dao.ts` — `failPausedRun(runId, reason)`: a status CAS
  (`WHERE status = 'paused'`) so a settle that lost the race cannot overwrite a live run.
- `packages/app/src/workflow/external-job-settle.ts` (new) — `EXTERNAL_JOB_POLL_JOB`,
  `enqueueExternalJobPoll` (a delayed, single-attempt queue job), `externalJobPauseAt` (mirrors
  `operatorPauseAt`'s `nextAction - 1` cursor) and `settleExternalPause`, the one path every resume of
  a daemon pause goes through: poll once (or to terminal under `mode: 'wait'`), bind outputs and
  resume, or mark the record terminal and fail the paused run.
- `packages/app/src/workflow/actions/job-await.ts` — the `wait` option and the daemon branch: submit →
  record with the poll policy → enqueue one delayed poll → `{ok: true, pause: true}`. Re-entry on a
  non-terminal record only re-enqueues; a missing enqueuer throws instead of polling inline.
- `packages/app/src/workflow/builtins.ts` — wires `enqueueExternalJobPoll` into the runner.
- `packages/app/src/workflow/composition-lint.ts` — rejects a `wait` outside the enum, and a daemon
  action without a concrete `status` argv.
- `packages/app/src/services/workflow-resume-ops.ts` — `settleExternalPauseOnContinue` runs before
  answer resolution/drift consent/metadata writes; `pending` refuses with the job's identity, `--wait`
  settles here, success arrives as `externalOutputs` merged into `resumeVars`.
- `packages/app/src/services/workflow-service.ts` — `ContinuePausedOptions.externalWait`.
- `apps/cli/src/commands/workflow/continue.ts` — `--wait`, rejected together with `--async`.

**Why one settle path.** A skip-enter resume treats the pausing action as complete (engine
`README` §Interruption & resume), so `continue` must never resume a daemon pause blindly: both the
poller and the manual resume run the same settle, which either binds outputs or fails the run.

**Resume ownership.** `settleExternalPause` injects `resume`, so the manual path passes a no-op
(`continuePaused` itself resumes with the returned outputs) and a daemon passes its own resumer. The
engine's ownership claim inside `resumeRun` is what makes two settles resume once; the loser is
reported `stale` with `already claimed`.

Tests: `packages/app/tests/workflow/external-job-settle.test.ts` (14 cases: pending, succeeded,
failed, deadline, missing output, three strikes, not-paused and terminal staleness, worker-wait
staleness, concurrent-settle race, `mode: 'wait'` backoff, `externalJobPauseAt`),
`packages/app/tests/services/external-job-continue.test.ts` (a real paused run: manual continue
refuses, `--wait` resumes with the output bound, a failed job fails the run),
`packages/app/tests/workflow/actions/job-await.test.ts` (daemon submit/pause/enqueue, re-entry
re-enqueues without a submit, missing enqueuer, unknown `wait`), `packages/domain/tests/dao/run-dao.test.ts`
(`failPausedRun` CAS), and `apps/cli/tests/commands/workflow/continue.test.ts` (`--wait` + `--async`
rejected).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/actions/job-await.ts:109` daemon branch → `:130` `executeDaemon` (re-entry re-enqueues, `:138`) → `:158` `submitDaemon`; `packages/app/src/workflow/external-job-settle.ts:29` delayed single-attempt enqueue; `wait` enum `packages/app/src/workflow/actions/job-await.ts:65`; tests `packages/app/tests/workflow/actions/job-await.test.ts:405`, `:430`, `:448`, `:461`; real CLI `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts:150` (paused, no live pid, one queued poll) |
| R2 | MET | `packages/app/src/workflow/external-job-settle.ts:151` `settleExternalPause` (keyed record `:168`/`:354`, deadline `:192`, three strikes `:218`, status argv from the launch workdir `:276` — verify fix), `packages/domain/src/dao/run-dao.ts:172` `failPausedRun` CAS; tests `packages/app/tests/workflow/external-job-settle.test.ts:131`, `:152`, `:183`, `:202`, `:229`, `:247`, `:283`, `:303`, `packages/domain/tests/dao/run-dao.test.ts:504` |
| R3 | MET | `packages/app/src/services/workflow-resume-ops.ts:166` guard runs before answer resolution with the pinned `launchWorkdir`; `:358` `settleExternalPauseOnContinue` passes `cwd: launchWorkdir` (`:373`) and `key: pause.key` (`:380`); `--wait` flag `apps/cli/src/commands/workflow/continue.ts:74`; tests `packages/app/tests/services/external-job-continue.test.ts:102`, `apps/cli/tests/commands/workflow/continue.test.ts:119`, `:560` |
| R4 | MET | `packages/app/src/workflow/external-job-settle.ts:186`, `:244` engine ownership-claim loss maps to `already claimed`; tests `packages/app/tests/workflow/external-job-settle.test.ts:337`, `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts:194` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — A daemon-wait job.await pauses the run without holding a worker | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts:405` (pause: true, one delayed `workflow.external-job.poll`, 1 submit); `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts:150` (real `workflow run`, pid null/dead) |
| R3 — A succeeded job resumes the run with its outputs bound | MET | test | `packages/app/tests/services/external-job-continue.test.ts:102` (real paused run, `--wait` → done with output bound) |
| R4 — A failed or expired job fails the paused run | MET | test | `packages/app/tests/workflow/external-job-settle.test.ts:131`, `:152`, `:183`; `packages/app/tests/services/external-job-continue.test.ts:145` |
| R5 — A daemon poll and a manual continue never both resume | MET | test | `packages/app/tests/workflow/external-job-settle.test.ts:337` (1 resume, 1 `already claimed`); `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts:194` (due poll ‖ manual continue → one appended output line) |
| R6 — A manual continue never skips an unsettled external job | MET | test | `packages/app/tests/services/external-job-continue.test.ts:102` refusal mutates nothing; `packages/app/tests/workflow/external-job-settle.test.ts:283` settles the paused key |
| R7 — Worker polling stays the default and the no-daemon fallback | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts:200`, `:218`, `:235` worker cases unchanged; `wait` defaults to `worker` at `packages/app/src/workflow/actions/job-await.ts:65` |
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

- 2026-11-29T02:02:01.643Z todo → wip (system)
- 2026-11-29T02:03:14.583Z wip → testing (system)
- 2026-11-29T02:03:17.208Z testing → done (system)

