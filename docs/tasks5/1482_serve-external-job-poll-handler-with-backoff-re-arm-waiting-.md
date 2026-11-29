---
schema_version: 1
name: Serve external-job poll handler with backoff re-arm, waiting label and daemon E2E
status: todo
template: feature-impl
created_at: 2026-11-29T01:18:10.180Z
updated_at: "2026-11-29T01:22:02.528Z"
feature_id: D94
priority: P2
tags:
  - workflow
  - serve
  - job.await
  - D94
estimate_hours: 6

dependencies: ["1481", "1480"]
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

- [ ] R1. `spur self serve` registers `workflow.external-job.poll`; the handler loads the run and record, calls `settleExternalPause(once)` with the serve `childExecutor`, launch-workdir cwd and a child-process resumer, and: `pending` → enqueue `pollIndex+1` with `delay = min(intervalMs × backoff^(pollIndex+1), maxIntervalMs)`; `succeeded` → child `spur workflow continue <runId> --async` started once; `failed`/`stale` → no enqueue. The queue row always completes (job outcomes never fail the row).
- [ ] R2. A status-command failure (non-zero, timeout, invalid JSON) increments `statusFailures` and re-arms; the third consecutive failure settles as failed with the last stderr tail (redacted).
- [ ] R3. `workflow progress`/`trace` and the Board run view show "waiting on external job" (with provider, job id, progress) for a paused run whose current node holds a non-terminal `wait: 'daemon'` record, instead of the operator-pause hint.
- [ ] R4. Satellite `docs/design/external-jobs.md` keeps the §4 environment rule and §6 is promoted with the shipped shapes; ADR-155 → Accepted.

Out of scope: daemon liveness/auto-selection (excluded); multi-project daemon routing (serve is per project DB); websocket push; D95 resource admission.

### Acceptance Criteria

- [ ] AC1 — R2 — The serve daemon polls a pending job with backoff and re-arms
- [ ] AC2 — R8 — A poll chain stops when its run is no longer waiting
- [ ] AC3 — R9 — The downstream contract states the daemon environment rule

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
