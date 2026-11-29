---
schema_version: 1
name: "job.await resource admission: config limits, acquire before submit, renew and release"
status: done
template: feature-impl
created_at: 2026-11-29T01:27:15.202Z
updated_at: "2026-11-29T07:52:28.223Z"
feature_id: D95
priority: P2
tags:
  - workflow
  - job.await
  - D95
estimate_hours: 7

dependencies: ["1483", "1481"]
done_forced: "false"
done_reason: unforced close
---

## 1484. job.await resource admission: config limits, acquire before submit, renew and release

### Background

Implements: R1 — A configured resource limit is enforced by name; R3 — A re-entered job.await keeps its own slot; R4 — A run that is not admitted waits without submitting; R5 — A waiting run is admitted when the holder settles; R7 — A running job keeps its lease renewed.

Design authority: docs/design/external-jobs.md §7.2–7.3; ADR-156. Depends on the ts-db release (previous task), D93 1478 (`job.await`, record, cancel) and D94 1481 (settle path, `failPausedRun`). Spur provisions its DB from its own migration mirror, not ts-db's embedded migrations (`packages/domain/src/migrations.ts:60-66`), so adoption needs a Spur migration (next prefix after `drizzle/0057_*`).

**Refine corrections (2026-11-28)**
- Config schema cited at `packages/config/src/loader.ts:37` → that is an import; the definition is `packages/config/src/index.ts:1386` → Requirements re-pointed.

- Holder described as "the D93 stable key" → 1478's record map key is `${node}:${id}` (`docs/tasks5/1478_*` Design "Algorithm"). It repeats across runs of the same workflow, so step 1 of `tryAcquire` would renew another run's slot and admit past `max` → holder is frozen as the attempt's `SPUR_JOB_KEY` `<runId>:<node>:<id>[#<attempt>]` (`docs/design/external-jobs.md:52`), which is unique across runs and attempts.
- Wiring was unspecified → action runners are built in `registerSpurBuiltins` from `SpurWorkflowBuiltinsOptions` (`packages/app/src/workflow/builtins.ts:36`, `getDb` at :52) → `job.await` gets the lease DAO through `getDb` and its limits through a new option `externalJobResources`, injected by the composition root from config. No config key `externalJobs` exists yet (`packages/config/src/index.ts`), so this task adds it.
- Mirror migration shape was unspecified → Spur migrations are entries in `packages/domain/src/migrations.ts` (latest `0057` at :1668) plus a `drizzle/0057_*.sql` mirror. For a new table the entry is `0058_spur_cli_resource_leases` with `CREATE TABLE IF NOT EXISTS`, and no `addColumnIfMissing` is needed.
- Lease TTL `max(3 × maxIntervalMs, 60000)` → a status call can block up to `commandTimeoutMs` (default 60000, 1478 Options) between renewals, so a live holder can expire, and the 60s floor makes 1485's crash-reclaim E2E take a minute or more → TTL is now `2 × (maxIntervalMs + commandTimeoutMs)`; satellite §7.2 updated.
- A waiting record with no `jobId` → 1478's record assumes `jobId` is present → this task widens it to `jobId: string | null` with state `'admitting'`; satellite §7.3 updated.

### Requirements

- [x] R1. Config and validation:
  - `spurConfigSchema` (`packages/config/src/index.ts:1386`) accepts `externalJobs.resources: Record<string, positive int>`, defaulting to `{}`.
  - `job.await` accepts `resource?: string`.
  - `collectJobAwaitViolations` (from 1478) rejects a non-string `resource`.
  - Undeclared resources are rejected by the runner at execute, before submit, because validation has no config. The error names the resource and the config key.
- [x] R2. Bump `@gobing-ai/ts-db` (catalog) to the released version (`0.8.9` — the lockstep release carrying ts-db `0015_resource_leases`; the task text anticipated 0.9.0). Add migration `0058_spur_cli_resource_leases` (`packages/domain/src/migrations.ts` + `drizzle/0058_spur_cli_resource_leases.sql`) that mirrors ts-db `0015_resource_leases` byte-for-byte, using `IF NOT EXISTS`.
- [x] R3. Entry with a recorded non-terminal `jobId` calls `renew`; it never acquires or submits again. Entry that will submit calls `tryAcquire({resource, max, holder: SPUR_JOB_KEY, ownerRef: runId, ttlMs: 2 × (maxIntervalMs + commandTimeoutMs)})`. A record with `jobId: null` counts as not yet submitted.
- [x] R4. When not admitted:
  - write the record with `jobId: null`, `state: 'admitting'` and `admission {resource, state: 'waiting', held, max, since}`;
  - retry with backoff `intervalMs → maxIntervalMs`, honouring the abort signal;
  - at `since + deadlineMs`, fail with "not admitted to `<resource>` within `<deadlineMs>`ms". A `null` deadline waits indefinitely.

  This applies in both wait modes; a daemon-wait run pauses only after it is admitted and has submitted.
- [x] R5. Once admitted, record `admission.state = 'held'` with `acquiredAt`. Every status poll renews the lease, in both the worker loop and 1481's `settleExternalPause` pending branch. If `renew` returns false, set `admission.lost = true`, re-attempt `tryAcquire`, and emit one warning; never submit again.
- [x] R6. `release` runs, and the record gets `admission.state = 'released'`, on:
  - submit failure;
  - a terminal outcome in worker mode;
  - a terminal outcome in `settleExternalPause`.

  `WorkflowRunOps.cancel` (`packages/app/src/services/workflow-run-ops.ts:284`) and 1481's `failPausedRun` callers also call `releaseByOwner(runId)`.

### Acceptance Criteria

- [x] AC1 — R1 — A configured resource limit is enforced by name
- [x] AC2 — R3 — A re-entered job.await keeps its own slot
- [x] AC3 — R4 — A run that is not admitted waits without submitting
- [x] AC4 — R5 — A waiting run is admitted when the holder settles
- [x] AC5 — R7 — A running job keeps its lease renewed

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:27:48.112Z

- **Q: Per-action `max`?** Closed: no; limits live in spur config so workflows cannot disagree.
- **Q: Daemon-side admission after pause?** Deferred (owner: future D95 follow-up if GPU waits prove long): needs stored submit argv with secret refs; today a daemon-wait run waits for admission in its worker.
- **Q: TTL configurable?** Closed: derived `max(3 × maxIntervalMs, 60000)`; add a knob only on evidence.

#### Q&A entry — 2026-11-29T01:33:42.604Z

- **Q: TTL formula?** Closed (supersedes the earlier entry): `2 × (maxIntervalMs + commandTimeoutMs)`, which tolerates one late renewal and keeps the E2E fast. Still no config knob.
- **Q: Holder key?** Closed: the attempt's `SPUR_JOB_KEY`, never `<node>:<id>` (that repeats across runs).

### Design

**Where.**
- `packages/app/src/workflow/actions/job-await.ts` (1478): add an admission step before submit and a renew call in the poll loop. The ctor gains `leases?: () => Promise<ResourceLeaseDao>` and `resources: Readonly<Record<string, number>>`.
- `packages/app/src/workflow/builtins.ts`: add option `externalJobResources` and build the DAO from `getDb`.
- `packages/app/src/workflow/external-job-settle.ts` (1481): renew in the pending branch, release on terminal.
- `WorkflowRunOps.cancel`: call `releaseByOwner`.
- `packages/config` schema.
- Migration entry and SQL mirror.

**Frozen names.**
- Config key `externalJobs.resources`; action option `resource`; builtins option `externalJobResources`.
- Holder = `SPUR_JOB_KEY` of the submitting attempt.
- 1478's `externalJobRecordSchema` gains `jobId: string | null` and state `'admitting'`. `readExternalJobs` and the 1478 entry logic treat `jobId: null` as not submitted.
- Record field `admission: {resource, state: 'waiting'|'held'|'released', held?, max?, since?, acquiredAt?, lost?}`, written through `ExternalJobStore.put`, which uses the `mergeMetadata` object merge.

**Anti-patterns.**
- No admission state in app memory.
- No per-action `max`.
- Never release from a non-terminal path.
- Never submit again after a lost lease.
- Do not key the holder on `${node}:${id}`.
- Release failures are logged and never mask the job outcome.

**ponytail:** a daemon-wait run waits for admission in its worker, because submit argv is redacted (satellite §4). The upgrade path is in §7.3.

**Budget.** 7h. Tests use in-memory SQLite with the 0058 DDL; there is no multi-process proof here (1485 owns it).

### Plan

- [x] Failure list first in `packages/app/tests/workflow/actions/job-await.test.ts`:
  - undeclared resource fails with no submit;
  - admitted → submit count 1;
  - not admitted → backoff, then fail at the deadline naming the resource;
  - re-entry renews (submit count stays 1);
  - two runs of the same workflow at max 1 → only one admitted (holder uniqueness);
  - lost lease → warning, no resubmit;
  - release on each terminal path;
  - cancel → releaseByOwner.
- [x] Config schema + builtins option + composition-root injection
- [x] ts-db bump + `0058` entry + SQL mirror + migration test (fresh DB and existing DB)
- [x] Runner admission, renew and release; settle-path and cancel hooks
- [x] `bun run spur-check`

### Solution

**Change map**

- `packages/config/src/index.ts` — `externalJobsConfigSchema` (`resources: Record<name, positive int>`,
  default `{}`) on `spurConfigSchema`, so limits live in project config and a workflow cannot disagree.
- `packages/contracts/src/external-jobs.ts` — the record's `jobId` becomes `string | null` (defaulted
  `null`, because `json_patch` deletes null members) and `jobStateSchema` gains Spur-side `admitting`;
  `admission {resource, state: 'waiting'|'held'|'released', held?, max?, since?, acquiredAt?, lost?}`.
  `packages/contracts/src/runs.ts` mirrors both on `externalJobViewSchema`.
- `packages/domain/src/migrations.ts` + `drizzle/0058_spur_cli_resource_leases.sql` —
  `RESOURCE_LEASES_SCHEMA_SQL` and the `0058_spur_cli_resource_leases` entry: a byte-compatible mirror
  of ts-db's released `0015_resource_leases` with `IF NOT EXISTS`, so a DB where the DAO created the
  table first converges.
- `packages/domain/src/index.ts` — re-exports `ResourceLeaseDao` and its types. The
  `ts-db-only-in-domain` rule (ADR-011) forbids `packages/app` importing ts-db directly, so the app
  consumes the facade through Spur's domain package.
- `packages/app/src/workflow/actions/job-await.ts` — `resource` option; ctor gains
  `leases`/`resources`/`warn`; `admit` (validates the name against config, waits with backoff, writes
  the `admitting` record, honours the deadline and the abort signal), `renewAdmission` (renew before
  every poll, mark `lost`, warn once, re-acquire, never resubmit), `releaseAdmission` (returns the
  `released` admission to persist).
- `packages/app/src/workflow/external-job-settle.ts` — renew on the pending branch, release on a
  terminal branch and in `failSettle`.
- `packages/app/src/services/workflow-run-ops.ts` — `cancel` releases every lease the run owns
  (`releaseByOwner`), best-effort so a release failure cannot change the cancellation outcome.
- `packages/app/src/services/workflow-engine-factory.ts` + `builtins.ts` —
  `externalJobResources: spurConfig.externalJobs.resources` threaded to the runner, which builds the
  DAO from the same `getDb`.
- `packages/app/src/workflow/composition-lint.ts` — rejects a non-string/empty `resource`.

**Why the holder is the job key.** `SPUR_JOB_KEY` (`<runId>:<node>:<id>[#attempt]`) is unique per
attempt, so two runs of the same workflow, or a retried attempt, cannot collide on a slot; `<node>:<id>`
repeats across runs.

**Why the worker waits instead of the daemon.** Submit argv is redacted in the record (satellite §4),
so a daemon cannot submit after admission. A daemon-wait run therefore admits in its worker and pauses
only once admitted and submitted — the documented ponytail in the task Design, with §7.3 as the
upgrade path.

Tests: `packages/app/tests/workflow/actions/job-await.test.ts` (undeclared resource refused before
submit naming the config key; admitted → one submit + slot released; refusal → backoff,
`jobId: null`/`admitting` record, deadline failure; admission after the holder releases; re-entry
renews and never re-acquires; lost lease warns once and never resubmits; two runs at `max 1` → one
admitted; cancel releases the owner's slots), `external-job-settle.test.ts` (pending renew, terminal
release, fail-path release, lost lease), `workflow-cancel-external-service.test.ts` (cancel releases
only the run's own slots), `packages/config/tests/loader.test.ts` (schema defaults + rejections),
`packages/domain/tests/dao/migrations.test.ts` (0058 mirror, fresh DB, and convergence with a
ts-db-created table; pinned migration counts updated to 59).

**Verify-pass fixes (verifyall, 2026-11-28)**

- Daemon submit never persisted the `held` admission, so the D94 settle could neither renew nor release it. The lease expired mid-job, and a second run could be admitted past `max`. `submitDaemon` now records `admission` on the pending record (`packages/app/src/workflow/actions/job-await.ts:216`).
- Daemon re-entry on an interrupted `admitting` record (`jobId: null`, no status argv) enqueued a poll that could never settle. It now admits and submits the same attempt (`packages/app/src/workflow/actions/job-await.ts:140`), matching satellite §7.3 "Entry, no record or `jobId: null`".
- A daemon submit failure or an invalid submit answer leaked the held slot until TTL. Both now release it, like the worker path.
- Regression tests: `packages/app/tests/workflow/actions/job-await.test.ts:700`, `packages/app/tests/workflow/actions/job-await.test.ts:744`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/config/src/index.ts:1392` resources record of positive ints, default {}; `packages/app/src/workflow/actions/job-await.ts:653` non-string resource rejected; undeclared resource fails before submit naming the key `packages/app/src/workflow/actions/job-await.ts:470`; tests `packages/config/tests/loader.test.ts:117`, `packages/app/tests/workflow/actions/job-await.test.ts:509` |
| R2 | MET | `package.json:39` ts-db 0.8.9; `drizzle/0058_spur_cli_resource_leases.sql:1` + `packages/domain/src/migrations.ts:1697`; mirror/convergence test `packages/domain/tests/dao/migrations.test.ts:327` |
| R3 | MET | worker re-entry with jobId polls/renews, never re-submits `packages/app/src/workflow/actions/job-await.ts:117`; daemon re-entry on a `jobId: null` admitting record admits and submits the same attempt `packages/app/src/workflow/actions/job-await.ts:140` (verify fix); tests `packages/app/tests/workflow/actions/job-await.test.ts:591`, `packages/app/tests/workflow/actions/job-await.test.ts:700` |
| R4 | MET | admit loop: admitting record with jobId null, backoff, abort, deadline error `packages/app/src/workflow/actions/job-await.ts:459-528`; message at `packages/app/src/workflow/actions/job-await.ts:515`; test `packages/app/tests/workflow/actions/job-await.test.ts:543` |
| R5 | MET | held admission recorded in both modes `packages/app/src/workflow/actions/job-await.ts:216` (daemon, verify fix) and `packages/app/src/workflow/actions/job-await.ts:284` (worker); worker renew `packages/app/src/workflow/actions/job-await.ts:531`; daemon settle renew `packages/app/src/workflow/external-job-settle.ts:206`; tests `packages/app/tests/workflow/actions/job-await.test.ts:647`, `packages/app/tests/workflow/external-job-settle.test.ts:557`, `packages/app/tests/workflow/external-job-settle.test.ts:597`, `packages/app/tests/workflow/actions/job-await.test.ts:744` |
| R6 | MET | release on submit failure in both modes `packages/app/src/workflow/actions/job-await.ts:163-185` and worker path; terminal settle release `packages/app/src/workflow/external-job-settle.ts:237`, failed settle `packages/app/src/workflow/external-job-settle.ts:313`; cancel `releaseByOwner` `packages/app/src/services/workflow-run-ops.ts:314`; tests `packages/app/tests/workflow/external-job-settle.test.ts:571`, `packages/app/tests/workflow/external-job-settle.test.ts:584`, `packages/app/tests/services/workflow-cancel-external-service.test.ts:116`, `packages/app/tests/workflow/actions/job-await.test.ts:744` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — A configured resource limit is enforced by name | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts:681` |
| R3 — A re-entered job.await keeps its own slot | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts:591` |
| R4 — A run that is not admitted waits without submitting | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts:543` |
| R5 — A waiting run is admitted when the holder settles | MET | test | `packages/app/tests/workflow/actions/job-await.test.ts:563` |
| R7 — A running job keeps its lease renewed | MET | test | `packages/app/tests/workflow/external-job-settle.test.ts:557`; `packages/app/tests/workflow/actions/job-await.test.ts:744` |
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

- 2026-11-29T04:28:10.412Z todo → wip (system)
- 2026-11-29T04:29:23.987Z wip → testing (system)
- 2026-11-29T04:29:26.293Z testing → done (system)

