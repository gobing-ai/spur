---
schema_version: 1
name: job.await action, spur.job/v1 contract and durable external-job record
status: todo
template: feature-impl
created_at: 2026-11-29T00:51:53.969Z
updated_at: "2026-11-29T01:11:14.306Z"
feature_id: D93
priority: P2
tags:
  - workflow
  - job.await
estimate_hours: 8

---

## 1478. job.await action, spur.job/v1 contract and durable external-job record

### Background

Implements: R1 — The downstream job contract is a versioned JSON schema for submit, status and cancel; R2 — job.await submits once and records the job id on the run before polling; R3 — A succeeded job binds its outputs to run vars and the run advances; R4 — Polling backs off between attempts up to a cap; R5 — A failed job or an expired deadline fails the action with the downstream reason; R6 — An interrupted run resumed with workflow continue re-polls and never re-submits; R7 — A run started with --async polls in its detached worker without a daemon.

Design authority: docs/design/external-jobs.md §3.1–3.3, §3.4 Recovery; ADR-154.

**Refine corrections (2026-11-28)**
- SPUR_JOB_KEY built from engine `actionId` → `actionId` is a new persisted row per execution (`node_modules/@gobing-ai/ts-dual-workflow-engine/dist/action-step.js:31`), so it changes on rerun-enter and would re-submit → key is `<runId>:<node>:<id>[#<attempt>]` using an author-stable `id` option (default `job`); the "prove actionId stability" plan step is removed.
- Record as `metadata.externalJobs[]` written read-modify-write in a transaction → `RunDao.mergeMetadata` uses SQLite `json_patch` (`packages/domain/src/dao/run-dao.ts:153`), which replaces arrays wholesale but merges object members → record is an object map keyed `"<node>:<id>"`, one atomic `mergeMetadata` per write, no transaction.
- "Workflow validation rejects…" implied run-time enforcement → collectors run only in `workflow validate` (`packages/app/src/services/workflow-inspect-ops.ts:192-205`) → validator rule added there AND the runner re-validates its own options at execute; `resumeRerun` (a node property) is enforced by the validator only.
- Re-entry semantics for loops were unspecified → terminal `succeeded` record returns its outputs with no submit; terminal `failed` record starts attempt + 1 (new key suffix).

### Requirements

- [ ] R1. `packages/contracts` exports Zod schemas `jobSubmitResultSchema`, `jobStatusResultSchema`, `jobCancelResultSchema` (with `schema: 'spur.job/v1'` literal) and their inferred types; status `state` is exactly `pending | running | succeeded | failed`.
- [ ] R2. A `job.await` built-in action (registered in `packages/app/src/workflow/builtins.ts`) runs `submit` with env `SPUR_JOB_KEY=<runId>:<node>:<id>[#<attempt>]` only when no non-terminal or succeeded record exists for `(node, id)`, and persists the record via `RunDao.mergeMetadata` before the first `status` call.
- [ ] R3. Polling uses `intervalMs` (default 5000) × `backoff` (default 1.5) capped at `maxIntervalMs` (default 60000); each poll updates `state/progress/message/lastPolledAt` (writes throttled to ≥1 s); `succeeded` maps `outputs` to `setVars` (a missing mapped key fails); `failed` fails with the downstream `error`; deadline expiry fails naming `deadlineMs`; three consecutive status-command failures (non-zero exit, timeout, invalid JSON) fail the action; abort `signal` stops polling and leaves the record non-terminal.
- [ ] R4. `collectJobAwaitViolations` (in `packages/app/src/workflow/composition-lint.ts`, wired into `workflow validate`) rejects a job.await missing `submit`/`status`/`deadlineMs`, a `status`/`cancel` argv without `{jobId}`, duplicate `id` within one node, or a host node without `resumeRerun: true`; the runner re-checks option types at execute and fails loud.
- [ ] R5. An interrupted run resumed by `spur workflow continue` (sync and `--async`) re-polls the recorded job with submit count unchanged; an `--async` run polls to completion with no `spur self serve` running.

Out of scope: cancel propagation and progress/trace (1479); server endpoints and Board (1480); daemon polling (D94); resource admission (D95); any knowledge-kit change.

### Acceptance Criteria

- [ ] AC1 — The downstream job contract is a versioned JSON schema for submit, status and cancel
- [ ] AC2 — job.await submits once and records the job id on the run before polling
- [ ] AC3 — A succeeded job binds its outputs to run vars and the run advances
- [ ] AC4 — Polling backs off between attempts up to a cap
- [ ] AC5 — A failed job or an expired deadline fails the action with the downstream reason
- [ ] AC6 — An interrupted run resumed with workflow continue re-polls and never re-submits
- [ ] AC7 — A run started with --async polls in its detached worker without a daemon

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:11:14.305Z

- **Q: Idempotency key source?** Closed: author-stable `id` option (default `job`) — engine `actionId` is per-execution. (refine 2026-11-28)
- **Q: Record storage?** Closed: object map in run metadata via `mergeMetadata`/`json_patch`; a table is deferred to D94 if cross-run scans need an index.
- **Q: Loop re-entry after a failed job?** Closed: new attempt, new key suffix; succeeded re-entry is idempotent.
- **Q: Store outputs in the record?** Closed: no — fetched from `status` on succeeded re-entry; avoids persisting possibly sensitive values.

### Design

**WHAT/WHY.** A typed action is the only way cancel, progress and the Board learn that a job id exists; correctness (no re-submit) comes from the record + idempotency key, not from where polling runs (ADR-154).

**Frozen names.**
- Contract: `packages/contracts/src/external-jobs.ts` — `JOB_CONTRACT_SCHEMA = 'spur.job/v1'`, `jobSubmitResultSchema {schema?, jobId, provider?}`, `jobStatusResultSchema {state, progress?: 0..1, message?, outputs?: Record<string,string>, error?}`, `jobCancelResultSchema {cancelled, message?}`, `externalJobRecordSchema` (shape below; 1479/1480 reuse it). Re-export from the contracts index.
- Record (`metadata.externalJobs["<node>:<id>"]`): `{node, id, attempt, provider, jobId, key, submittedAt, state, progress: number|null, message: string|null, lastPolledAt: string|null, terminalAt: string|null, cancel: {argv: string[]}|null, commandTimeoutMs}`. No `outputs` values in the record (they go to run vars only — may be sensitive).
- App: `packages/app/src/workflow/actions/job-await.ts` — `JobAwaitActionRunner implements ActionRunner` (`kind = 'job.await'`), ctor `(store: ExternalJobStore, processExecutor: ProcessExecutor, clock?: {now(): number; sleep(ms, signal?): Promise<void>})`.
- Store: `packages/app/src/workflow/external-job-store.ts` — `readExternalJobs(metadata): Record<string, ExternalJobRecord>` (tolerant reader, mirrors `readHostPauses` in `host-pause.ts`), `class ExternalJobStore { constructor(getDb); get(runId, key); put(runId, record) }` — `put` = `new RunDao(db).mergeMetadata(runId, {externalJobs: {[key]: record}})`.
- Options: `id` (default `job`), `provider`, `submit: string[]`, `status: string[]`, `cancel?: string[]`, `intervalMs`, `backoff`, `maxIntervalMs`, `deadlineMs: number|null` (required key; `null` = none, ADR-112), `commandTimeoutMs` (default 60000), `outputs?: Record<runVar, outputKey>`.

**Algorithm.** key = `${node}:${id}`; read record → non-terminal: poll; succeeded: return `setVars` from a fresh `status` call (outputs are not stored), no submit; failed/absent: attempt+1, run submit (env `SPUR_JOB_KEY`), validate with schema, `put` record, then poll loop. `{jobId}` substituted per argv element (exact token replace, no shell). Deadline measured from `submittedAt` so a resumed run keeps its original budget.

**Seams.** `SpurWorkflowBuiltinsOptions` already carries `getDb` and `processExecutor` (`builtins.ts`); register only when both are present (same conditional style as other runners). Child env is built with `childProcessEnv` (`packages/app/src/workflow/actions/child-env.ts`) plus `SPUR_JOB_KEY`; error strings are redacted with the injected `secretValues`.

**Anti-patterns.** Do not key on `ctx.actionId`. Do not use a shell string. Do not write the whole `externalJobs` map (clobbers concurrent cancel writes). Do not re-expand `${…}` templates (engine already did — see `http-request.ts` note). Do not add a DB migration or table.

**Handoff.** 1479 consumes `externalJobRecordSchema`, `readExternalJobs` and the stored `cancel.argv`; 1480 consumes `readExternalJobs` and the contract schemas. This task leaves `WorkflowCancelResult` and the progress schema untouched.

### Plan

- [ ] Write the failure list first (submit non-zero, invalid JSON, missing jobId, status flapping, deadline, abort, missing output key, duplicate id, missing resumeRerun) as test names in `packages/app/tests/workflow/actions/job-await.test.ts` (R2–R4)
- [ ] Fake downstream fixture `packages/app/tests/fixtures/fake-job.ts` (bun script: submit/status/cancel over a temp JSON state file, counts submits, honours SPUR_JOB_KEY idempotency)
- [ ] Contract schemas + index export (R1); schema test in `packages/contracts/tests`
- [ ] `external-job-store.ts` over `RunDao.mergeMetadata` with in-memory SQLite test proving two concurrent `put`s of different keys both survive (R2)
- [ ] `JobAwaitActionRunner` + conditional registration in `builtins.ts` (R2, R3)
- [ ] `collectJobAwaitViolations` + wiring in `workflow-inspect-ops.ts` validate (R4)
- [ ] CLI test in `apps/cli/tests/commands/workflow/continue.test.ts`: interrupted job.await run → `continue` → submit count 1 (R5)
- [ ] Heavy E2E `apps/cli/tests/commands/workflow/job-await.heavy.test.ts`: `run --async`, kill worker mid-poll, `continue --async`, assert submit count 1 and outputs bound; write `.spur/run/e2e/job-await-receipt.json` (R5)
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
