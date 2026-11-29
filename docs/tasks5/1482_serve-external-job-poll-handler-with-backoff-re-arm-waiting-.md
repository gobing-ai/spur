---
schema_version: 1
name: Serve external-job poll handler with backoff re-arm, waiting label and daemon E2E
status: done
template: feature-impl
created_at: 2026-11-29T01:18:10.180Z
updated_at: "2026-11-29T06:24:04.981Z"
feature_id: D94
priority: P2
tags:
  - workflow
  - serve
  - job.await
  - D94
estimate_hours: 6

dependencies: ["1481", "1480"]
done_forced: "false"
done_reason: unforced close
---

## 1482. Serve external-job poll handler with backoff re-arm, waiting label and daemon E2E

### Background

Implements: R2 — The serve daemon polls a pending job with backoff and re-arms; R8 — A poll chain stops when its run is no longer waiting; R9 — The downstream contract states the daemon environment rule.

Design authority: docs/design/external-jobs.md §6.3, §6.5, §3.4/§4 environment rule; ADR-155. Depends on the settle-path task.

**Refine corrections (2026-11-28)**
- cwd 'launch workdir from run metadata' was vague → `definitionSource.workdir` (run-dao.ts:38) via the resume-ops.ts:126 rule → Design frozen.
- Board seam path unstated → apps/web/src/modules/observability/run-recovery.ts + its test → Design names both.
- Dependency on 1480 (run-recovery/ExternalJobsTab) missing from dependencies[] → added with `spur task deps` (now [1481, 1480]).

### Requirements

- [x] R1. `spur self serve` registers `workflow.external-job.poll`; the handler loads the run and record, calls `settleExternalPause(once)` with the serve `childExecutor`, launch-workdir cwd and a child-process resumer, and: `pending` → enqueue `pollIndex+1` with `delay = min(intervalMs × backoff^(pollIndex+1), maxIntervalMs)`; `succeeded` → child `spur workflow continue <runId> --async` started once; `failed`/`stale` → no enqueue. The queue row always completes (job outcomes never fail the row).
- [x] R2. A status-command failure (non-zero, timeout, invalid JSON) increments `statusFailures` and re-arms; the third consecutive failure settles as failed with the last stderr tail (redacted).
- [x] R3. `workflow progress`/`trace` and the Board run view show "waiting on external job" (with provider, job id, progress) for a paused run whose current node holds a non-terminal `wait: 'daemon'` record, instead of the operator-pause hint.
- [x] R4. Satellite `docs/design/external-jobs.md` keeps the §4 environment rule and §6 is promoted with the shipped shapes; ADR-155 → Accepted.

### Acceptance Criteria

- [x] AC1 — R2 — The serve daemon polls a pending job with backoff and re-arms
- [x] AC2 — R8 — A poll chain stops when its run is no longer waiting
- [x] AC3 — R9 — The downstream contract states the daemon environment rule

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:19:36.126Z

- **Q: Long-lived poller vs re-arming queue job?** Closed: re-arming delayed job; reuses leases and survives restart.
- **Q: Resume inside serve?** Closed: no; child `continue --async` so the workflow tail never runs in the daemon.
- **Q: Daemon env lacks provider credentials?** Closed: contract rule (satellite §4) — downstream commands own their credentials.

### Design

**WHAT/WHY.** A self-re-arming delayed queue job reuses the leased `DBQueueConsumer`: lease renewal, restart survival and the drain policy all come with it. Each attempt is one short status call, so no long-lived poller exists to supervise. The resume runs in a child `spur workflow continue --async`, so a long workflow tail never occupies a serve queue slot (ADR-155).

**Frozen names.**
- Handler `handleExternalJobPoll(deps, job)` in `packages/app/src/workflow/external-job-settle.ts`, next to 1481's `settleExternalPause`.
- Registered in `apps/server/src/serve.ts` beside `SCHEDULER_CUSTOM_JOB` (:1201) with `registry.register(EXTERNAL_JOB_POLL_JOB, …)`.
- Child executor: the existing `childExecutor` (`serve.ts:1180`).
- cwd: the run's pinned launch workdir `definitionSource.workdir` (`packages/domain/src/dao/run-dao.ts:38`), resolved exactly as `continuePaused` does (`pinned?.workdir ?? ctx.cwd`, `packages/app/src/services/workflow-resume-ops.ts:126`).
- Child resumer: `resume = (runId) => childExecutor.run([spurBin, 'workflow', 'continue', runId, '--async', '--json'], {cwd})`.
- Re-arm delay: `min(intervalMs × backoff^(pollIndex+1), maxIntervalMs)`, enqueued with `createJobQueue(db).enqueue(EXTERNAL_JOB_POLL_JOB, {runId, key, pollIndex: pollIndex + 1}, {delay, maxRetries: 1})`.
- Progress/Board label: `waitingOn: 'external-job'` on the progress projection when the run is paused and the current node holds a non-terminal `wait: 'daemon'` record. It is an optional field on `workflowProgressProjectionSchema` (`packages/contracts/src/runs.ts`), next to 1479's `externalJobs`. The Board's `apps/web/src/modules/observability/run-recovery.ts` (test: `apps/web/tests/modules/observability/run-recovery.test.ts`) shows "waiting on external job" instead of the operator-pause hint.

**Child resume and the settle path.** The child `continue --async` hits 1481's guard, re-polls (an idempotent read), sees `succeeded` and resumes with outputs. The handler therefore passes a resumer that only spawns the child; it does not pass outputs. That costs a duplicate status call and buys a single resume path.

**Anti-patterns.**
- No in-process `continuePaused` from the handler.
- No retry-by-throw (`maxRetries: 1` per poll row).
- Never fail the queue row for a job outcome; the row always completes.
- No polling when the run is not `paused`.

**Dependencies.** Assumes from 1481: `EXTERNAL_JOB_POLL_JOB`, `settleExternalPause`, the record fields `poll` and `statusFailures`. From 1479: `externalJobs` on progress. From 1480: `ExternalJobsTab` and the run-recovery hint seam. Last task in D94; promotes the satellite §6 and ADR-155.

### Plan

- [ ] Failure list first in `packages/app/tests/workflow/external-job-poll-handler.test.ts`: pending re-arm with computed delay, cap at max, succeeded spawns child once, failed stop, stale stop, 3× status failure (R1, R2)
- [ ] `handleExternalJobPoll` + serve registration; `apps/server/tests` case via `processOnce()` (R1)
- [ ] `waitingOn` projection field + `progress.test.ts`/`trace.test.ts` cases + Board hint + web test (R3)
- [ ] Heavy E2E `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts`: daemon-wait run pauses with no live worker pid; drive `processOnce()` until fake job succeeds; assert outputs bound + submit count 1; race handler vs manual continue → one claim; write `.spur/run/e2e/job-await-daemon-receipt.json`
- [ ] Doc promotion (R4)
- [ ] `bun run spur-check`

### Solution

**Change map**

- `packages/app/src/workflow/external-job-settle.ts` — `handleExternalJobPoll` (one short status call
  per attempt: `pending` re-arms, `succeeded` starts the child resume once, `failed`/`stale` stop the
  chain, the row always completes), `rearmDelayMs` (`min(intervalMs × backoff^pollIndex,
  maxIntervalMs)`), `externalJobLaunchWorkdir` (the run's pinned launch workdir, mirroring
  `continuePaused`), and a correction in `settleExternalPause`: a record another settle already marked
  `succeeded` is re-polled for its outputs and resumed rather than reported stale — that is the handoff
  the daemon's child `continue` relies on (design §6.2). A `failed` record is still nothing to settle.
- `apps/server/src/serve.ts` — registers `EXTERNAL_JOB_POLL_JOB` beside the scheduler job: parses the
  payload defensively, resolves the launch workdir, and passes `childExecutor` plus a resumer that
  spawns `<spur> ` + `externalJobResumeArgs(runId)` (`workflow continue <runId> --async --yes --answer yes
  --json`) from that workdir. The child never occupies a serve queue slot; a nonzero child exit throws
  with its output so the row fails visibly instead of stranding the run paused.
- `packages/app/src/workflow/progress-projection.ts` — `isWaitingOnExternalJob` and the optional
  `waitingOn: 'external-job'` on the projection when a run is `paused` and its current node holds a
  non-terminal `wait: 'daemon'` record.
- `packages/contracts/src/runs.ts` — `waitingOn: z.literal('external-job').optional()` on
  `workflowProgressProjectionSchema` (additive; `schemaVersion` stays 1).
- `apps/web/src/modules/observability/run-recovery.ts` + `TraceTab.tsx` — the recovery guidance reads
  `waitingOn` and offers `spur workflow continue <runId> --wait` with "no answer required", instead of
  the operator-pause answer flags.
- `docs/design/external-jobs.md` — §6 promoted with the shipped surfaces and the visibility shape; §4
  keeps the daemon environment rule, now naming the launch-workdir cwd and the child resume.
  `docs/00_ADR.md` ADR-155 → **Accepted**.

**Why the succeeded-record correction.** The daemon's poll handler settles through a child
`continue`, and that child hits 1481's guard with the record already terminal. Without the re-poll
branch the chain would refuse its own success. Outputs are never stored, so the guard's one fresh
status call is what binds them, and the engine's ownership claim keeps the resume once-only.

**Why a job outcome never fails the row.** A job outcome is data: `failed` and `stale` end the chain
with no enqueue, and the queue row completes. Retrying by throwing would burn `maxRetries` and re-poll
a dead run. The one exception is a refused child resume: the record is already `succeeded`, so nothing
would re-poll it, and the failed row is the only place the stranded run shows.

**Verify-pass fixes (heavy E2E).** The daemon E2E surfaced two P1 defects, both fixed test-first:
(1) the child resume lacked `--answer`, so the headless-continue guard (`apps/cli/src/commands/workflow/continue.ts:150`)
refused it with exit 2 and the run never resumed — fixed by `externalJobResumeArgs` (`external-job-settle.ts`)
plus the nonzero-exit throw in `serve.ts`, with `apps/server/tests/serve.test.ts` asserting both; (2) `pollOnce`
ran the status argv with no cwd, so the daemon resolved relative downstream paths against its own cwd —
fixed by threading `SettleExternalPauseDeps.cwd` (serve passes the launch workdir, `continuePaused`
passes its `launchWorkdir`), asserted by `external-job-settle.test.ts` "runs the status argv from the launch workdir".

Tests: `packages/app/tests/workflow/external-job-settle.test.ts` (handler: pending re-arm with the
computed delay, cap at `maxIntervalMs`, succeeded resumes once, failed stops, stale after a cancel,
three-strike status failure → failed run; plus the succeeded-record re-entry and `rearmDelayMs`),
`packages/app/tests/services/external-job-continue.test.ts` (queue-driven E2E: the action's own poll
row drains through `createQueueConsumer().processOnce()`, the run reaches `done` with the output
bound, one submit, no successor row), `packages/app/tests/workflow/progress-projection-external-jobs.test.ts`
(`waitingOn`), `apps/web/tests/modules/observability/run-recovery.test.ts` (`--wait` hint).

Heavy E2E: `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts` (lane `concurrent`,
`cli-spawn`, `config/test-lanes.json`) runs the Plan item through the real CLI: `workflow run` pauses with
no live worker pid and one queued poll; the real `handleExternalJobPoll` drained via `processOnce()` re-arms
at 40 then 50 ms, succeeds and resumes through the child `continue --async`; outputs bind, one submit, no
successor row. A race leg fires a due poll beside a manual `continue` and asserts one appended output
line. Receipt: `.spur/run/e2e/job-await-daemon-receipt.json`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/external-job-settle.ts:400` `handleExternalJobPoll` (duplicate-row guard `:408`), `:447` `rearmDelayMs`, `:368` `externalJobLaunchWorkdir`, `:442` `externalJobResumeArgs` (adds `--answer yes` — verify fix); registration `apps/server/src/serve.ts:1212`, child resume `:1261`, nonzero-exit throw `:1266`; tests `packages/app/tests/workflow/external-job-settle.test.ts:451`, `:466`, `:483`, `apps/server/tests/serve.test.ts:1764`, `:1778`; real CLI chain `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts:150` |
| R2 | MET | `packages/app/src/workflow/external-job-settle.ts:218` third consecutive status failure fails via redacting `failSettle`; test `packages/app/tests/workflow/external-job-settle.test.ts:507` |
| R3 | MET | `packages/app/src/workflow/progress-projection.ts:312` `isWaitingOnExternalJob`, `:745` projection; `packages/contracts/src/runs.ts:147`; Board `apps/web/src/modules/observability/run-recovery.ts:242`; tests `packages/app/tests/workflow/progress-projection-external-jobs.test.ts:86`, `:93`, `apps/web/tests/modules/observability/run-recovery.test.ts:181` |
| R4 | MET | `docs/design/external-jobs.md:144` §4 environment rule (launch-workdir cwd), `docs/design/external-jobs.md:198` §6.3 resume argv + refused-child rule; `docs/00_ADR.md:3099` ADR-155 Accepted |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R2 — The serve daemon polls a pending job with backoff and re-arms | MET | test | `packages/app/tests/workflow/external-job-settle.test.ts:451`; `packages/app/tests/services/external-job-continue.test.ts:176`; `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts:168` (pending, pending at 40/50 ms, then succeeded) |
| R8 — A poll chain stops when its run is no longer waiting | MET | test | `packages/app/tests/workflow/external-job-settle.test.ts:495` (cancelled run → stale, no enqueue), `:483`, `:466` (duplicate poll after success → one child resume) |
| R9 — The downstream contract states the daemon environment rule | MET | command | `rg -n 'Environment \(D94' docs/design/external-jobs.md` → `144`; `rg -n '^## 6\. Daemon' docs/design/external-jobs.md` → `161` |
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

- 2026-11-29T02:08:58.231Z todo → wip (system)
- 2026-11-29T02:09:53.545Z wip → testing (system)
- 2026-11-29T02:09:55.670Z testing → done (system)

