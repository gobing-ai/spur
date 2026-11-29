---
schema_version: 1
name: Serve external-job poll handler with backoff re-arm, waiting label and daemon E2E
status: todo
template: feature-impl
created_at: 2026-11-29T01:18:10.180Z
updated_at: "2026-11-29T01:19:23.787Z"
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

### Requirements

- [ ] R1. `spur self serve` registers a `workflow.external-job.poll` handler (beside `SCHEDULER_CUSTOM_JOB` in `apps/server/src/serve.ts`) that calls `settleExternalPause(once)` with the serve child executor and the run's launch workdir as cwd; `pending` re-enqueues `pollIndex+1` with `delay = min(intervalMs × backoff^(pollIndex+1), maxIntervalMs)`; `succeeded` resumes through a child `spur workflow continue <runId> --async`; `failed`/`stale` stops the chain; the queue row always completes.
- [ ] R2. Status-command failures increment a record counter; three consecutive failures settle as failed.
- [ ] R3. Progress/trace and the Board label a paused run whose current node holds a non-terminal `wait: daemon` record as "waiting on external job".
- [ ] R4. The satellite's environment rule is present and the satellite/ADR-155 are promoted on completion.

Out of scope: daemon liveness; multi-project daemons; D95.

### Acceptance Criteria

- [ ] AC1 — R2 — The serve daemon polls a pending job with backoff and re-arms
- [ ] AC2 — R8 — A poll chain stops when its run is no longer waiting
- [ ] AC3 — R9 — The downstream contract states the daemon environment rule

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: self-re-arming delayed queue job over a long-lived poller (reuses lease renewal, survives daemon restart). Resume in a child process so the workflow tail never runs inside serve. Anti-patterns: no in-process `continuePaused` from the handler; no retry-by-throw to drive polling (would burn `maxRetries`).

### Plan

- [ ] Failure list first (pending re-arm delay, succeeded child spawn, failed stop, stale stop, 3x status failure) as test names
- [ ] Handler + registration + server tests with `processOnce()`
- [ ] Waiting label in progress/trace/Board
- [ ] Heavy E2E `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts` + receipt
- [ ] Doc promotion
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
