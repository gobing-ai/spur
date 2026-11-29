---
schema_version: 1
name: External job cancel propagation and progress/trace projection
status: todo
template: feature-impl
created_at: 2026-11-29T00:51:53.972Z
updated_at: "2026-11-29T01:11:16.631Z"
feature_id: D93
priority: P2
tags:
  - workflow
  - job.await
estimate_hours: 4

dependencies: ["1478"]
---

## 1479. External job cancel propagation and progress/trace projection

### Background

Implements: R8 — Cancelling a run that waits on an external job invokes the job's cancel verb; R9 — A failing downstream cancel still cancels the run and reports the failure; R10 — workflow progress and trace expose the waiting external job.

Design authority: docs/design/external-jobs.md §3.4 Cancel, Progress / trace.

**Refine corrections (2026-11-28)**
- Progress field added only in `projectWorkflowProgress` → the wire shape is `workflowProgressProjectionSchema` in `packages/contracts/src/runs.ts:82` and is served by `GET /runs/{runId}/progress` → add optional `externalJobs` to that schema too (additive, `schemaVersion` stays 1).
- Records read as an array → 1478 stores an object map keyed `"<node>:<id>"` → read via `readExternalJobs` from 1478; cancel outcome written per key with `mergeMetadata`.
- Cancel ordering vs the live worker was unstated → `WorkflowRunOps.cancel` (`packages/app/src/services/workflow-run-ops.ts:284`) signals the pid first; the worker's abort leaves records non-terminal (1478 R3), so cancel reads records after `cancelRun` and owns the remote side.

### Requirements

- [ ] R1. `WorkflowRunOps.cancel` keeps its current order (signal pid → `cancelRun`), then for each non-terminal record in `metadata.externalJobs` with a `cancel.argv` runs it (`{jobId}` substituted, bounded by the record's `commandTimeoutMs`), marks the record `state: 'failed'`, `message: 'cancelled'`, `terminalAt`, and returns `externalCancels: [{key, jobId, ok, message}]` on `WorkflowCancelResult` (omitted when no records). Records without `cancel.argv` are reported `ok: false, message: 'no cancel verb'`.
- [ ] R2. A failing, timed-out or invalid-JSON downstream cancel never changes `finalized`/`status` of the run cancellation; its stderr tail (redacted) is the `message`. `spur workflow cancel --json` prints `externalCancels`; human output prints one line per job.
- [ ] R3. `projectWorkflowProgress` and `workflowProgressProjectionSchema` expose optional `externalJobs: [{key, node, provider, jobId, state, progress, message, submittedAt, elapsedMs}]` (`elapsedMs` = now − submittedAt while non-terminal, terminalAt − submittedAt after); `spur workflow trace` renders a "waiting external" block from it.

Out of scope: HTTP cancel route and Board (1480); retries of a failed downstream cancel; D94/D95.

### Acceptance Criteria

- [ ] AC1 — Cancelling a run that waits on an external job invokes the job's cancel verb
- [ ] AC2 — A failing downstream cancel still cancels the run and reports the failure
- [ ] AC3 — workflow progress and trace expose the waiting external job

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:11:16.630Z

- **Q: Who cancels the remote job — worker or cancel op?** Closed: the cancel op, from the stored argv; worker abort only stops polling.
- **Q: Retry a failed downstream cancel?** Closed: no; reported in `externalCancels`. Deferred retry to D94 (daemon owns background work).

### Design

**WHAT/WHY.** Cancel reads the stored cancel argv from the record so it never re-resolves the definition (the YAML may have drifted, the worker may be dead). The run's cancellation outcome is independent of the downstream outcome — a provider outage must not leave a run un-cancellable.

**Frozen names.** `ExternalCancelOutcome {key, jobId, ok, message}` and `WorkflowCancelResult.externalCancels?: ExternalCancelOutcome[]` in `packages/app/src/services/workflow-service.ts:141`; `externalJobViewSchema` + optional `externalJobs` on `workflowProgressProjectionSchema` in `packages/contracts/src/runs.ts`; helper `cancelExternalJobs(db, runId, processExecutor, secretValues)` in `packages/app/src/workflow/external-job-store.ts` (next to 1478's store).

**Where.** `workflow-run-ops.ts` cancel (needs a `ProcessExecutor` — inject through the same app context the run ops already use; no new global); `progress-projection.ts` reads `runRow` metadata already loaded; `apps/cli/src/commands/workflow/cancel.ts` and `trace.ts` render.

**Anti-patterns.** Do not cancel from inside the worker's abort handler (worker may be gone). Do not block or fail `cancel` on downstream errors. Do not bump `schemaVersion`. Do not cancel records already terminal.

**Dependencies.** Assumes from 1478: `externalJobRecordSchema`, `readExternalJobs`, `ExternalJobStore.put`, the stored `cancel.argv` and `commandTimeoutMs`. Leaves for 1480: `externalJobViewSchema` (the endpoint reuses it) and `WorkflowCancelResult.externalCancels` (the HTTP cancel returns it).

### Plan

- [ ] Failure list first in `packages/app/tests/services/workflow-cancel-external.test.ts`: cancel verb ok, non-zero, timeout, invalid JSON, no cancel argv, terminal record skipped, run already terminal (R1, R2)
- [ ] `cancelExternalJobs` + `WorkflowCancelResult.externalCancels` + wiring in `WorkflowRunOps.cancel` (R1, R2)
- [ ] CLI cancel rendering + `apps/cli/tests/commands/workflow/cancel.test.ts` cases (R2)
- [ ] `externalJobViewSchema` + projection field + `apps/cli/tests/commands/workflow/progress.test.ts` and `trace.test.ts` cases (R3)
- [ ] Extend 1478's heavy E2E: cancel a second waiting run, assert fake cancel ran once and run is `failed`; append to the receipt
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
