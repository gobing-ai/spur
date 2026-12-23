---
kind: design
title: "External jobs: the job.await action and the downstream job contract"
status: implemented
created_at: 2026-11-28
updated_at: 2026-11-28
related: [D93, D94, D95]
tags: [contract, workflow, action, D93, D94, D95]
derived_from: [ADR-154, ADR-155, ADR-156, ADR-112, 01_PRD]
---

# External jobs: the `job.await` action and the downstream job contract

## 1. Issue and scope

Downstream pipelines (knowledge-kit image, audio and video generators) submit renders to remote
providers (Replicate, MiniMax, ComfyUI, Colab, music engines) that take minutes to half an hour.
Today each provider hand-rolls submit → poll → timeout inside one blocking `kk` process, wrapped in a
`shell` action. A crash or kill loses the remote job id, so a retry re-submits and re-bills; a
workflow `cancel` never reaches the provider; and Spur only sees an opaque long shell step.

D93 adds one built-in action, `job.await`, plus a small downstream contract. It does **not** add a
second engine, a queue, a daemon poller (D94) or cross-process resource admission (D95).

## 2. Context and constraints

- Actions are registered through `host.registerAction` (`packages/app/src/workflow/builtins.ts`);
  `ActionRunContext` carries `runId`, `actionId`, `stateOrNodeId`, `vars`, `signal`, `metadata` but
  no persistence handle, so durable state is injected by Spur (precedent: host-pause metadata,
  `packages/app/src/workflow/host-pause.ts`).
- An interrupted run resumes with `rerun-enter`, which the engine allows only on nodes marked
  `resumeRerun: true` (engine README §Interruption & resume). Paused runs resume `skip-enter`.
- `spur workflow run --async` already detaches a worker; `workflow cancel` already signals its process
  group and marks the run failed (`packages/app/src/services/workflow-run-ops.ts:284`).
- Child processes use the existing `ts-runtime` process executor and env redaction (no shell; argv).

## 3. Solution

### 3.1 Downstream contract (`spur.job/v1`)

Three commands per job kind, each printing exactly one JSON object on stdout, exit 0 on a valid
answer (a failed *job* is still exit 0 with `state: "failed"`); non-zero exit means the *command*
failed and is retried within the poll budget.

| Verb | Input | Output |
| --- | --- | --- |
| `submit` | env `SPUR_JOB_KEY` (stable idempotency key), the action's `args` | `{ "jobId": string, "provider"?: string }` |
| `status` | `jobId` (argv placeholder `{jobId}`) | `{ "state": "pending"\|"running"\|"succeeded"\|"failed", "progress"?: 0..1, "message"?: string, "outputs"?: Record<string,string>, "error"?: string }` |
| `cancel` | `jobId` | `{ "cancelled": boolean, "message"?: string }` |

`submit` **must** return the existing job for a repeated `SPUR_JOB_KEY`. The key is
`<runId>:<node>:<id>[#<attempt>]` (`id` is the action's author-stable `id` option, default `job`;
the engine `actionId` is a fresh row per execution and is never used). It closes the window between the remote accept and
Spur's local record: a crash there re-runs `submit`, which returns the same job. The Zod schema lives in
`packages/contracts` (`jobContract`), versioned by a `schema` literal so `v2` can coexist.

### 3.2 The `job.await` action

```yaml
- id: render
  resumeRerun: true            # required; validator rejects a job.await node without it
  actions:
    - type: job.await
      options:
        id: render-image       # default `job`; unique per node (validator)
        provider: replicate
        submit: ["kk", "job", "submit", "image-gen", "--brief", "${vars.brief}"]
        status: ["kk", "job", "status", "image-gen", "{jobId}"]
        cancel: ["kk", "job", "cancel", "image-gen", "{jobId}"]   # optional
        intervalMs: 5000       # default 5000
        backoff: 2             # default 1.5
        maxIntervalMs: 60000   # default 60000
        deadlineMs: 3600000    # required; `null` = no deadline (ADR-112 semantics)
        commandTimeoutMs: 60000 # per submit/status/cancel call
        outputs: { video_path: path }   # status.outputs key → run var
```

Execution (one action invocation):

1. Look up the external-job record for `(node, id)` in run metadata. Non-terminal → resume polling,
   no submit. Terminal `succeeded` → return its outputs again, no submit (idempotent re-entry).
   Terminal `failed` or none → run `submit` with `SPUR_JOB_KEY` (attempt + 1 after a failed record,
   so a loop retry is a new job), then **write the record before the first status call**.
2. Poll `status` with exponential backoff capped at `maxIntervalMs`; after each poll update the
   record's `state`, `progress`, `message`, `lastPolledAt` (write-throttled to ≥1 s).
3. `succeeded` → map `outputs` to `setVars`; missing mapped key fails the action. `failed` → fail with
   `error`. Deadline → fail naming the deadline. `signal` abort → stop polling, leave the record
   non-terminal (cancel owns the remote side).
4. Status command failures (non-zero, unparseable) count as a failed poll; three consecutive failures
   fail the action. Never re-submit when a record exists.

The action holds its worker while polling. That is the D93 ceiling; D94 releases it by pausing and
letting `spur self serve` poll.

### 3.3 Run-metadata record

`metadata.externalJobs` on the run row, an object keyed `"<node>:<id>"` (additive; no migration):

```json
{ "render:render-image": { "node": "render", "id": "render-image", "attempt": 1, "provider": "replicate", "jobId": "j-1", "key": "<run>:render:render-image",
  "submittedAt": "…", "state": "running", "progress": 0.4, "message": null, "lastPolledAt": "…",
  "terminalAt": null, "cancel": { "argv": ["kk","job","cancel","image-gen","{jobId}"] } } }
```

Written through `ExternalJobStore` with `RunDao.mergeMetadata({externalJobs: {[key]: record}})`:
SQLite `json_patch` merges object members, so each write replaces one entry atomically and a
concurrent worker poll and cancel never clobber each other's entries (an array would be replaced
wholesale). The cancel argv is stored so `workflow cancel` does not need to re-resolve the definition.

### 3.4 Recovery, cancel and visibility

- **Recovery:** `spur workflow continue <run>` (sync or `--async`) on an interrupted run re-enters the
  node (`resumeRerun: true`), the action finds the record and resumes polling. Submit count stays 1.
- **Cancel:** `WorkflowRunOps.cancel` first signals the worker as today, then for every record with a
  non-terminal state runs its stored cancel argv (bounded by `commandTimeoutMs`) and returns
  `externalCancels: [{ jobId, ok, message }]`. A failing cancel never blocks the run cancellation.
- **Progress / trace:** `projectWorkflowProgress` and the contract schema
  `workflowProgressProjectionSchema` gain an optional `externalJobs[]` (record + `elapsedMs`;
  `schemaVersion` stays 1). `elapsedMs` counts to `terminalAt` once a job settles.
  `spur workflow trace` prints a "Waiting external" block from it, and `traceRun` carries the
  projection's jobs so the command needs no second read.
- **Server / Board:** `runsContract.externalJobs` — `GET /runs/external-jobs?status=active|all`
  (served under `/api`) lists records across runs through `listExternalJobs` (newest `submittedAt`
  first, capped at 200). The route is registered BEFORE `/api/runs/:runId`: both are two-segment
  paths. D93 adds `runsContract.cancel` — `POST /runs/{runId}/cancel` → `WorkflowAppService.cancel`
  (404 `RUN_NOT_FOUND` for an unknown run), behind the same edge controls as every other project
  mutation: same-origin CSRF on the serve, and the gateway's host allowlist + CSRF guard on a public
  origin (`gatewayGuard`; project routes carry no bearer token). The **External Jobs** section of
  Observability's Jobs tab (`?tab=external-jobs` still lands there) lists provider, job id, node, state, progress, elapsed and the run link, with a confirm-then-cancel control on that route; downstream Board
  modules consume the same endpoints. Live push is out of scope — the section refreshes on demand.

## 4. Contract and compatibility

- New public surface (operator-consented in planning run 0ad48a22): action type `job.await`, its
  options schema, `metadata.externalJobs[]`, the progress/trace field, the read endpoint, and the
  `spur.job/v1` downstream contract. All additive; existing workflows are untouched.
- Validator rules (`collectJobAwaitViolations` in `composition-lint.ts`, wired into `workflow
  validate`): `job.await` requires `submit`, `status`, `deadlineMs` and a `resumeRerun: true` host
  node; `{jobId}` must appear in `status`/`cancel` argv; `id` unique per node. The keys of a
  `job.await` `outputs` map count as declared vars for the undeclared shell-var check (0674 R5),
  so a later shell action reads them without a `vars:` entry. Validation runs only
  in `workflow validate`, so the runner re-checks its own options at execute and fails loud.
- Secrets: argv and env go through existing redaction before persistence; `outputs` values are
  stored only in run vars, not in the record.
- Environment (D94, built): `status` and `cancel` may run from the `spur self serve` daemon (launchd
  env, the run's pinned launch workdir as cwd via `externalJobLaunchWorkdir`), not the submitting
  shell. Downstream commands must resolve their own credentials/config (e.g. project `.env`) and must
  not rely on variables exported only in the submitter's shell. The daemon resume runs as a child
  `spur workflow continue <runId> --async` (§6.3 argv), so a long workflow tail never occupies a serve queue slot.

## 5. Tradeoffs and open questions

- **In-worker polling vs daemon (chosen: in-worker for D93).** Correctness (no re-submit) comes from
  the record + idempotency key, not from where polling runs. Daemon polling is D94.
- **Record in run metadata vs a new table.** Metadata keeps D93 migration-free; D94 may need an
  indexed table for cross-run scans — the endpoint hides the storage.
- **Generic shell vs typed action.** A typed action is what lets cancel, progress and the Board know
  a job id exists; a shell convention cannot.
- Resolved (refine 2026-11-28): engine `actionId` is a new row per execution
  (`ts-dual-workflow-engine/dist/action-step.js:31`), so the key uses the author-stable `id`.

## 6. Daemon-driven polling (D94, ADR-155 — built)

### 6.1 Shape

`job.await` gains `wait: worker | daemon` (default `worker` = §3.2 unchanged). With `daemon`:

1. Submit and record exactly as §3.2 step 1; the record additionally stores
   `wait: "daemon"`, `status: {argv}` and the poll policy (`intervalMs`, `backoff`, `maxIntervalMs`,
   `deadlineMs`, `commandTimeoutMs`, `outputs` mapping — keys only, never values).
2. Enqueue `workflow.external-job.poll` with payload `{runId, key, pollIndex: 0}` and
   `delay: intervalMs` on the project queue (`createJobQueue`, `packages/domain/src/db.ts:120`).
3. Return `{ok: true, pause: true}`. The engine suspends after the action; the worker exits.

Re-entry with a non-terminal daemon record (e.g. rerun after a crash before the pause landed)
re-enqueues one poll and pauses again; it never polls inline and never re-submits.

Shipped surfaces: `wait`, `status`, `poll` and `statusFailures` on the record
(`packages/contracts/src/external-jobs.ts`); `EXTERNAL_JOB_POLL_JOB`,
`enqueueExternalJobPoll`, `externalJobPauseAt` and `settleExternalPause` in
`packages/app/src/workflow/external-job-settle.ts`; the daemon branch in
`JobAwaitActionRunner`; the `serve` poll handler `handleExternalJobPoll`.

### 6.2 One settle path

`settleExternalPause(runId, {mode: 'once' | 'wait'})` in
`packages/app/src/workflow/external-job-settle.ts` is the only code that decides an external pause:

| Status result | Action |
| --- | --- |
| `pending` / `running` | update record (§3.3 fields); return `pending` |
| `succeeded` | resume via `WorkflowAppService.continuePaused(runId, {externalOutputs})`: skip-enter with the mapped outputs merged into resume vars; record → terminal |
| `failed` / deadline passed | record → terminal; `RunDao.failPausedRun(runId, reason)` (CAS `status = 'paused'` → `failed`, `terminal_reason`); return `failed` |
| run not paused / record terminal | return `stale` — no status call |

A missing mapped output key on `succeeded` is treated as `failed` naming the key, matching §3.2.

### 6.3 Who calls it

- **Daemon:** the serve handler for `workflow.external-job.poll` (registered beside
  `SCHEDULER_CUSTOM_JOB`, `apps/server/src/serve.ts:1201`) runs `settleExternalPause(once)` with the
  serve `childExecutor` and `cwd` = the run's launch workdir. `pending` → enqueue the next poll with
  `delay = min(intervalMs × backoff^(pollIndex+1), maxIntervalMs)`; `succeeded` → the resume runs in
  a child `spur workflow continue <runId> --async --yes --answer yes --json` (`externalJobResumeArgs`;
  the long workflow tail never runs inside the daemon, and the headless-continue guard requires an
  explicit answer even though a daemon pause has no gate). A nonzero child exit fails the queue row with
  its output, since the record is already `succeeded` and nothing would re-poll it.
  `failed`/`stale` → no re-enqueue. Otherwise the handler completes its queue row; status
  command failures count like §3.2 step 4 (three consecutive → `failed`), tracked in the record.
- **Manual continue:** `continuePaused` detects an external pause — the snapshot's
  `actionResume.nextAction - 1` points at a `job.await` with `wait: daemon` (`externalJobPauseAt`,
  mirroring `operatorPauseAt` in `workflow-resume-ops.ts`) — *before* any resume, and calls
  `prepareExternalPauseOnContinue`. This read-only preflight obtains mapped outputs without changing
  job records, run status or admission leases. The winning engine ownership claim revalidates and
  commits the prepared settlement before executing the next action. `pending` refuses with
  "external job still running (progress p); the serve
  daemon will resume it" and mutates nothing; `--wait` uses `mode: 'wait'` (inline backoff poll
  until terminal). A plain skip-enter that would bypass the action is therefore impossible.

### 6.4 Exactly-once resume

Both callers end in `continuePaused` → engine `resumeRun` → `claimRunOwnership` CAS. One wins;
a losing continuation commits no prepared settlement. The winner revalidates the external job
record against its prepared identity before committing. Duplicate poll chains (a re-arm
after a lease expiry, a re-entry re-enqueue) are harmless — every poll ends `stale` once the run is
no longer paused.

A poll row keeps the queue's default retries, so a crash mid-poll is polled again. If the job succeeded
but the child resume was refused, the retry does not resume again: it fails with `was not resumed`, so
the stranded run stays visible as a failed queue row.

### 6.5 Visibility

The progress projection carries `waitingOn: 'external-job'` when a PAUSED run's current node holds a
non-terminal `wait: 'daemon'` record (`isWaitingOnExternalJob`), and `externalJobs` shows provider,
job id, progress and elapsed. The Board's run-recovery guidance reads that label and offers
`spur workflow continue <runId> --wait` instead of an answer flag, so a daemon pause is never
presented as an operator pause.

### 6.6 Non-goals

No daemon liveness detection (none exists; `wait` is the author's choice), no new table, no engine
change, no in-daemon workflow execution, no resource admission (D95).

## 7. Resource admission (D95, ADR-156 — built)

### 7.1 Lease primitive (released ts-db)

ts-libs `packages/db` gained table `resource_leases` and `ResourceLeaseDao`, released in the lockstep
`@gobing-ai/ts-*` **0.8.9** (ts-libs `feat/resource-lease-dao`, tag `@gobing-ai/ts-db-v0.8.9`).
There is no Spur-local table: the primitive is reusable by every ts-db consumer (knowledge-kit
replaces `kk lock` with it).

| Column | Meaning |
| --- | --- |
| `resource` TEXT, `holder` TEXT | PK `(resource, holder)`; holder = caller key (Spur: the §3.3 stable key) |
| `owner_ref` TEXT NULL | grouping for bulk release (Spur: run id) |
| `acquired_at`, `renewed_at`, `expires_at` | RFC3339 / epoch ms; a row is live while `expires_at > now` |

```ts
tryAcquire({ resource, max, holder, ttlMs, ownerRef? }):
  Promise<{ admitted: true; lease: ResourceLease; reclaimed: string[] }
        | { admitted: false; held: number; max: number; holders: ResourceLease[] }>
renew(resource, holder, ttlMs): Promise<boolean>     // false = lease lost (expired + reclaimed)
release(resource, holder): Promise<boolean>          // idempotent
releaseByOwner(ownerRef): Promise<number>
list({ resource? }): Promise<ResourceLease[]>        // live rows only
```

`tryAcquire` is three statements, and only the last carries the invariant:

1. Renew the caller's own live row (`UPDATE … WHERE resource=? AND holder=? AND expires_at>?`). If
   it changes a row, the call is admitted (re-entry keeps its slot).
2. `DELETE` the expired rows for the resource, returning them as `reclaimed`.
3. `INSERT … SELECT … WHERE (SELECT count(*) … live rows for resource) < ?max ON CONFLICT DO NOTHING`.

Step 3 is a single SQLite statement, so it is atomic across processes on one database file under any
adapter (bun-sqlite WAL with `busy_timeout`, ts-libs `packages/db/src/adapters/bun-sqlite.ts:30-33`, or D1).
No `BEGIN IMMEDIATE` dependency is introduced. Spur provisions its DB from its own migration mirror —
`0058_spur_cli_resource_leases` (`packages/domain/src/migrations.ts`, `drizzle/0058_spur_cli_resource_leases.sql`)
is byte-compatible with the ts-db DDL, adding only `IF NOT EXISTS` so a database where the DAO created
the table first converges. `packages/app` consumes the DAO through the `@gobing-ai/spur-domain`
re-export, because `ts-db-only-in-domain` (ADR-011) forbids importing ts-db outside the domain
package.

### 7.2 Configuration

Limits live in spur config, not in workflows, so two workflows cannot disagree about a maximum:

```yaml
externalJobs:
  resources:
    colab-gpu: 1
    replicate: 4
```

`job.await` gains `resource?: string`. The validator (`collectJobAwaitViolations`) checks its type.
The runner rejects an undeclared resource before submit; validation has no config to check it against.
The lease TTL is derived, not configured: `ttlMs = 2 × (maxIntervalMs + commandTimeoutMs)`. A renewal
can come as late as one full interval plus one status call that hits its timeout, and the factor of 2
absorbs one such late renewal.

### 7.3 Lifecycle in `job.await`

| Point | Behaviour |
| --- | --- |
| Entry, record has `jobId` | `renew`; never acquire again, never submit again |
| Entry, no record or `jobId: null` | `tryAcquire(holder = SPUR_JOB_KEY of the attempt, ownerRef = runId)`. The holder is never `<node>:<id>`, which repeats across runs |
| Not admitted | write the record with `jobId: null`, `state: "admitting"`, `admission: {resource, state: "waiting", held, max, since}`; back off `intervalMs → maxIntervalMs` and retry until `since + deadlineMs`; then fail "not admitted to `<resource>` within deadline". This happens in **both** wait modes. |
| Admitted | record `admission: {resource, state: "held", acquiredAt}`; submit (§3.2 / §6.1) |
| Each status poll (worker loop, D94 handler) | `renew`; `false` → record `admission.lost = true`, attempt `tryAcquire` again, and surface a warning (a submitted job cannot be withdrawn) |
| Terminal: submit failure, worker-mode settle, §6.2 settle, cancel | `release`. Cancel and `failPausedRun` also call `releaseByOwner(runId)` |

A daemon-wait run waits for admission in its worker and pauses only after submit.
`ponytail:` a GPU queue wait therefore holds a worker. The upgrade path is storing the submit argv
with secret references so that the D94 handler can submit after admission. Today the argv is redacted
before persistence and cannot be replayed.

### 7.4 Visibility and ceilings

- The `admission` field flows through the §3.4 progress, `trace`, `GET /runs/external-jobs` and the
  Board shapes. `spur workflow trace` prints `waiting on resource <name> (<held>/<max>)` for an
  `admitting` record, `holds <name>` for a holder, and `holds <name> (lease lost)` after a failed
  renewal. The Board External Jobs section carries a Resource column with the same states.
  `GET /runs/external-jobs?status=active` includes `admitting` records (they are non-terminal).
  Holders are the records with `admission.state = "held"`, so no new endpoint is needed.
- Ceiling: a live holder that misses renewals for a full TTL loses its slot, so a second job can be
  admitted. The interval-plus-timeout TTL bounds this, and `admission.lost` makes it visible.
- Non-goals: weighted slots, fairness or priority ordering, multi-database admission, migrating the
  in-process history-producer `exclusiveKey` (task 0806), downstream `kk lock` adoption.

## 8. Verification

- Unit/integration: fake downstream script (submit/status/cancel over a temp state file) drives
  R2–R10 in `packages/app/tests/workflow/actions/job-await.test.ts`.
- E2E (heavy): `apps/cli/tests/commands/workflow/job-await.heavy.test.ts` starts `--async`, kills the worker
  mid-poll, `continue`s, asserts submit count 1, then cancels a second run and asserts the fake cancel
  ran; writes `.spur/run/e2e/job-await-receipt.json`.
- Board: browser check of the Observability external-jobs list and cancel control.
- D94: `apps/cli/tests/commands/workflow/job-await-daemon.heavy.test.ts` runs a `wait: daemon` job,
  asserts the worker exited while paused, drives the serve handler with `processOnce()` until the fake
  job succeeds, asserts outputs bound and submit count 1; a race test fires the handler and a manual
  `continue` together and asserts one claim; writes `.spur/run/e2e/job-await-daemon-receipt.json`.
- D95: ts-db `ResourceLeaseDao` contention test (N `Bun.spawn` processes acquire on one file DB;
  never more than `max` admitted). `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts`
  starts three runs in separate processes against `colab-gpu: 1` and asserts at most one unsettled
  submit at any time and that all three complete. A killed holder is reclaimed after the TTL.
  Writes `.spur/run/e2e/job-await-admission-receipt.json`.
