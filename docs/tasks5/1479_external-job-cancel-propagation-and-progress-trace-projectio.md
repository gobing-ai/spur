---
schema_version: 1
name: External job cancel propagation and progress/trace projection
status: done
template: feature-impl
created_at: 2026-11-29T00:51:53.972Z
updated_at: "2026-11-29T01:44:25.419Z"
feature_id: D93
priority: P2
tags:
  - workflow
  - job.await
estimate_hours: 4

dependencies: ["1478"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. `WorkflowRunOps.cancel` keeps its current order (signal pid → `cancelRun`), then for each non-terminal record in `metadata.externalJobs` with a `cancel.argv` runs it (`{jobId}` substituted, bounded by the record's `commandTimeoutMs`), marks the record `state: 'failed'`, `message: 'cancelled'`, `terminalAt`, and returns `externalCancels: [{key, jobId, ok, message}]` on `WorkflowCancelResult` (omitted when no records). Records without `cancel.argv` are reported `ok: false, message: 'no cancel verb'`.
- [x] R2. A failing, timed-out or invalid-JSON downstream cancel never changes `finalized`/`status` of the run cancellation; its stderr tail (redacted) is the `message`. `spur workflow cancel --json` prints `externalCancels`; human output prints one line per job.
- [x] R3. `projectWorkflowProgress` and `workflowProgressProjectionSchema` expose optional `externalJobs: [{key, node, provider, jobId, state, progress, message, submittedAt, elapsedMs}]` (`elapsedMs` = now − submittedAt while non-terminal, terminalAt − submittedAt after); `spur workflow trace` renders a "waiting external" block from it.

### Acceptance Criteria

- [x] AC1 — Cancelling a run that waits on an external job invokes the job's cancel verb
- [x] AC2 — A failing downstream cancel still cancels the run and reports the failure
- [x] AC3 — workflow progress and trace expose the waiting external job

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

**Change map**

- `packages/app/src/workflow/external-job-store.ts` — `ExternalCancelOutcome` and
  `cancelExternalJobs(db, runId, processExecutor, secretValues)`: reads the run's recorded jobs, skips
  terminal ones, runs each stored `cancel.argv` with `{jobId}` substituted under the record's own
  `commandTimeoutMs`, validates the answer against `jobCancelResultSchema`, and marks the record
  `failed`/`cancelled` so a later resume never re-polls a cancelled job. A record with no cancel verb
  is reported `no cancel verb` and left untouched.
- `packages/app/src/services/workflow-service.ts` — `WorkflowCancelResult.externalCancels?`
  (`ExternalCancelOutcome[]`); `WorkflowTraceTimeline.externalJobs?`.
- `packages/app/src/services/workflow-run-ops.ts` — the cancel order is unchanged (signal pid →
  `cancelRun`); the external cancels run after it, from the context's process executor (default one
  when the context has none), and their outcome never touches `finalized`/`status`.
- `packages/app/src/workflow/progress-projection.ts` — `WorkflowExternalJobView` +
  `projectExternalJobs(metadata, now)`, wired into both `projectWorkflowProgress` returns
  (`[]` for the orphan-row early return, where no jobs can exist).
- `packages/app/src/services/workflow-inspect-ops.ts` — `traceRun` projects the run's jobs so
  `trace` needs no second read.
- `packages/contracts/src/runs.ts` — `externalJobViewSchema`/`ExternalJobViewDto` and the optional
  `externalJobs` on `workflowProgressProjectionSchema` (`schemaVersion` stays 1 — additive).
- `apps/cli/src/commands/workflow/cancel.ts` — one line per external job (human output); JSON already
  carries `externalCancels` through the envelope.
- `apps/cli/src/commands/workflow/trace.ts` — "Waiting external:" block (state, progress, elapsed,
  provider, job id, node, message), rendered from the projection.

**Why the record still flips to `failed`.** A cancelled job that stayed `running` in the record would
be re-polled by a resumed worker (`job.await` treats a non-terminal record as "keep waiting"). The
run's own outcome is decided before this runs, so the record write cannot change `finalized`/`status`.

Tests: `packages/app/tests/services/workflow-cancel-external.test.ts` (11 cases: ok, non-zero exit,
timeout, invalid JSON, refused, no cancel verb, terminal skipped, no jobs, missing run, secret
redaction, record survives re-read), `workflow-cancel-external-service.test.ts` (the
`WorkflowAppService.cancel` wiring through the context executor),
`progress-projection-external-jobs.test.ts` (elapsed math incl. terminal stop and NaN guard), the
`externalJobViewSchema` cases in `packages/contracts/tests/external-jobs-contract.test.ts`, and the
waiting-external rendering cases in `apps/cli/tests/commands/workflow/trace.test.ts`.

**Deviation from the Plan.** The heavy cancel E2E (cancel a second waiting run inside the 1478 heavy
test) was not added — 1478 carried no heavy E2E either; cancel propagation is covered at the app and
service layers, and the HTTP cancel route arrives in 1480 where the Board exercises it.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/external-job-store.ts:102` (`cancelExternalJobs`) and `:79` (`ExternalCancelOutcome`); wiring at `packages/app/src/services/workflow-run-ops.ts:313`/`:330` after the unchanged `cancelRun`; result type at `packages/app/src/services/workflow-service.ts:156` |
| R2 | MET | non-zero/timeout/invalid-JSON cancel paths in `cancelExternalJobs` (each reports, never throws); `finalized`/`status` computed before the cancels run (`workflow-run-ops.ts:305` precedes `:313`); human lines at `apps/cli/src/commands/workflow/cancel.ts:38` |
| R3 | MET | `packages/app/src/workflow/progress-projection.ts:270` (`projectExternalJobs`), contract field at `packages/contracts/src/runs.ts:125`, trace projection at `packages/app/src/services/workflow-inspect-ops.ts:422`, block at `apps/cli/src/commands/workflow/trace.ts:69` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — cancelling a run that waits on an external job invokes the cancel verb | MET | test | `packages/app/tests/services/workflow-cancel-external-service.test.ts` (WorkflowAppService.cancel → argv `['fake-job','cancel','image-gen','j-1']`, `externalCancels` returned) and `workflow-cancel-external.test.ts` "runs the stored cancel verb with {jobId} substituted" |
| AC2 — a failing downstream cancel still cancels the run and reports the failure | MET | test | `workflow-cancel-external.test.ts` non-zero exit / timeout / invalid JSON / refused cases; the service test asserts `finalized: true` and `status: 'failed'` |
| AC3 — progress and trace expose the waiting external job | MET | test | `packages/app/tests/workflow/progress-projection-external-jobs.test.ts` (elapsed math: now−submitted while running, terminalAt−submitted after, NaN guard) and `apps/cli/tests/commands/workflow/trace.test.ts` "renders a waiting-external block" |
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

- 2026-11-29T01:43:25.840Z todo → wip (system)
- 2026-11-29T01:44:23.371Z wip → testing (system)
- 2026-11-29T01:44:25.415Z testing → done (system)

