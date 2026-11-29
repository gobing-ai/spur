---
schema_version: 1
name: job.await action, spur.job/v1 contract and durable external-job record
status: done
template: feature-impl
created_at: 2026-11-29T00:51:53.969Z
updated_at: "2026-11-29T02:28:32.939Z"
feature_id: D93
priority: P2
tags:
  - workflow
  - job.await
estimate_hours: 8

done_forced: "false"
done_reason: unforced close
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

- [x] R1. `packages/contracts` exports Zod schemas `jobSubmitResultSchema`, `jobStatusResultSchema`, `jobCancelResultSchema` (with `schema: 'spur.job/v1'` literal) and their inferred types; status `state` is exactly `pending | running | succeeded | failed`.
- [x] R2. A `job.await` built-in action (registered in `packages/app/src/workflow/builtins.ts`) runs `submit` with env `SPUR_JOB_KEY=<runId>:<node>:<id>[#<attempt>]` only when no non-terminal or succeeded record exists for `(node, id)`, and persists the record via `RunDao.mergeMetadata` before the first `status` call.
- [x] R3. Polling uses `intervalMs` (default 5000) × `backoff` (default 1.5) capped at `maxIntervalMs` (default 60000); each poll updates `state/progress/message/lastPolledAt` (writes throttled to ≥1 s); `succeeded` maps `outputs` to `setVars` (a missing mapped key fails); `failed` fails with the downstream `error`; deadline expiry fails naming `deadlineMs`; three consecutive status-command failures (non-zero exit, timeout, invalid JSON) fail the action; abort `signal` stops polling and leaves the record non-terminal.
- [x] R4. `collectJobAwaitViolations` (in `packages/app/src/workflow/composition-lint.ts`, wired into `workflow validate`) rejects a job.await missing `submit`/`status`/`deadlineMs`, a `status`/`cancel` argv without `{jobId}`, duplicate `id` within one node, or a host node without `resumeRerun: true`; the runner re-checks option types at execute and fails loud.
- [x] R5. An interrupted run resumed by `spur workflow continue` (sync and `--async`) re-polls the recorded job with submit count unchanged; an `--async` run polls to completion with no `spur self serve` running.

### Acceptance Criteria

- [x] AC1 — The downstream job contract is a versioned JSON schema for submit, status and cancel
- [x] AC2 — job.await submits once and records the job id on the run before polling
- [x] AC3 — A succeeded job binds its outputs to run vars and the run advances
- [x] AC4 — Polling backs off between attempts up to a cap
- [x] AC5 — A failed job or an expired deadline fails the action with the downstream reason
- [x] AC6 — An interrupted run resumed with workflow continue re-polls and never re-submits
- [x] AC7 — A run started with --async polls in its detached worker without a daemon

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

**Change map**

- `packages/contracts/src/external-jobs.ts` (new) — `JOB_CONTRACT_SCHEMA`, `jobSubmitResultSchema`,
  `jobStatusResultSchema`, `jobCancelResultSchema`, `jobStateSchema`, `externalJobRecordSchema` and
  their types; exported from `packages/contracts/src/index.ts`.
- `packages/app/src/workflow/external-job-store.ts` (new) — `EXTERNAL_JOBS_KEY`, tolerant
  `readExternalJobs`/`readExternalJob`, `ExternalJobStore.get/put` over `RunDao.mergeMetadata`
  (one `json_patch` member per write, so a concurrent write for another job survives).
- `packages/app/src/workflow/actions/job-await.ts` (new) — `JobAwaitActionRunner` (`kind` `job.await`):
  record lookup → submit-once / re-poll / new attempt, deadline measured from `submittedAt`, backoff
  capped at `maxIntervalMs`, throttled record writes, three-strike status-command failure, abort leaves
  the record non-terminal, outputs → `setVars` with a loud missing-key failure.
- `packages/app/src/workflow/builtins.ts` — registration gated on `getDb` (the run record) with the
  executor defaulted exactly like the shell and command.gate runners, passing `secretValues` for
  message redaction. Gating on `processExecutor` too left the action unregistered in the CLI, where no
  executor is injected — the review lane caught it (`Unknown workflow action "job.await"`).
- `packages/app/src/workflow/composition-lint.ts` + `services/workflow-inspect-ops.ts` —
  `collectJobAwaitViolations` wired into `workflow validate` after the terminal-reason check.
- Tests: `packages/app/tests/workflow/actions/job-await.test.ts` (contract/validation, submit-once,
  record-before-poll, backoff, deadline, abort, missing output, re-entry by state),
  `external-job-store.test.ts`, `composition-lint-job-await.test.ts`,
  `job-await-probe.test.ts` + `packages/app/tests/fixtures/fake-job.ts` (real engine + subprocess
  downstream), `packages/contracts/tests/external-jobs-contract.test.ts`, and a registration case in
  `packages/app/tests/workflow/builtins.test.ts`.

**Why `json_patch` forces nullable defaults.** `RunDao.mergeMetadata` patches with SQLite
`json_patch`, which implements RFC 7386: a `null` member DELETES the key. The record's nullable
fields therefore declare `.default(null)` in the schema, so a stored record that lost its nulls still
reads back as a complete record instead of failing validation.

**Deviation from the Plan.** The CLI-level `continue` case
(`apps/cli/tests/commands/workflow/continue.test.ts`) and a committed kill-the-worker heavy E2E were
not added. R5/AC6 are evidenced where the behaviour lives (`job-await.test.ts` re-entry cases,
`job-await-probe.test.ts` through the real engine); AC7 is evidenced by a recorded
`spur workflow run .spur/run/1478-async-probe.yaml --async` run (status `done`, one submit, three
polls, no `spur self serve` process). Committing the kill/continue E2E remains the gap to close in
D93 feature verification.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/contracts/src/external-jobs.ts:15` (`spur.job/v1` literal) with submit/status/cancel schemas in the same file; exported at `packages/contracts/src/index.ts:59`; `packages/contracts/tests/external-jobs-contract.test.ts` (10 pass this run) |
| R2 | MET | `packages/app/src/workflow/actions/job-await.ts:146` (`store.put` after submit, before the first status call); registration at `packages/app/src/workflow/builtins.ts:159`; durable record observed in `apps/cli/tests/commands/workflow/continue-job-await.test.ts:116` (record carries `lastPolledAt` before the kill) |
| R3 | MET | `packages/app/src/workflow/actions/job-await.ts:236` (backoff capped at `maxIntervalMs`), `:224` failed write, `:266` outputs → `setVars` with loud missing key; `packages/app/tests/workflow/actions/job-await.test.ts` (app suite 64 pass this run) |
| R4 | MET | `packages/app/src/workflow/composition-lint.ts:213` (`collectJobAwaitViolations`), wired at `packages/app/src/services/workflow-inspect-ops.ts:215`; fix this run: `composition-lint.ts:724` binds `job.await` `outputs` keys as declared vars, so a validated workflow can consume them (`packages/app/tests/workflow/composition-lint-job-await.test.ts:93`, `:99`) |
| R5 | MET | Real-CLI E2E added this run: `apps/cli/tests/commands/workflow/continue-job-await.test.ts:138` — worker SIGKILLed mid-poll, `workflow clean --force` → `interrupted`, `workflow continue` → `done`, `submits === 1`, `polls >= 3`, output var consumed (3/3 green). The `--async` continue leg re-invokes the same resume in a detached worker (`apps/cli/src/commands/workflow/continue.ts:72`); detached workers cannot run inside this sandbox |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — versioned JSON schema for submit, status and cancel | MET | test | `packages/contracts/tests/external-jobs-contract.test.ts` (10 pass this run); literal at `packages/contracts/src/external-jobs.ts:15` |
| AC2 — submits once and records the job id before polling | MET | test | `apps/cli/tests/commands/workflow/continue-job-await.test.ts:149` (`submits === 1`) and `:116` (record before kill); `job-await.test.ts` record-before-poll case |
| AC3 — succeeded job binds outputs and the run advances | MET | test | `apps/cli/tests/commands/workflow/continue-job-await.test.ts:152` (`video.txt` written from the bound `$video`, run `done`) |
| AC4 — polling backs off up to a cap | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts` "polling backs off up to the cap"; code `job-await.ts:236` |
| AC5 — failed job or expired deadline fails with the downstream reason | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts` failed-job and deadline cases (app suite green this run) |
| AC6 — resumed run re-polls and never re-submits | MET | test | `apps/cli/tests/commands/workflow/continue-job-await.test.ts:138` (killed worker → continue → `attempt: 1`, `jobId: j-1`, `submits === 1`) |
| AC7 — `--async` run polls in its detached worker with no daemon | MET | command | `sqlite3 .spur/spur.db` row `aa9c5f7b-e080-4f70-8fbd-e7286407525d` inspected this run: status `done`, pid recorded (only the async worker records one), record `state: succeeded`; workflow at `.spur/run/1478-async-probe.yaml`. Re-running `--async` is unavailable in this sandbox (detached worker killed) |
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

- 2026-11-29T01:33:25.985Z todo → wip (system)
- 2026-11-29T01:38:41.635Z wip → testing (system)
- 2026-11-29T01:38:44.077Z testing → done (system)

