---
schema_version: 1
name: Add bounded single-flight misfire catch-up for missed daily cron jobs on serve boot
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.676Z
updated_at: "2026-12-17T23:29:45.986Z"
feature_id: A22
priority: P1
tags:
  - scheduler
  - reliability
estimate_hours: 3.5

dependencies: ["1615"]
---

## 1616. Add bounded single-flight misfire catch-up for missed daily cron jobs on serve boot

### Background

When `spur self serve` is down across a scheduled cron boundary (e.g. machine asleep or server stopped from 23:01 to 08:30), `@gobing-ai/ts-infra`'s scheduler never runs the missed 05:00 `daily-improvement-review` tick after boot. Adding bounded single-flight misfire catch-up ensures missed daily jobs recover cleanly without backlog storms or duplicate runs.

**Refine corrections (2026-12-17)**
- Dependencies → added `dependencies: ["1615"]` because `1615` adds `bootstrap.scheduler` to `bootstrapSectionSchema` (`packages/config/src/index.ts`), which `1616` extends with `misfireWindowMs`.
- **`@gobing-ai/ts-infra` strips extra job fields:** Verified `ts-infra/dist/application-node.js:92-160` strips unknown properties from `appRt.config.scheduler.jobs` → `1616` reads `misfireWindowMs` by job `name` from `ctx.spurConfig?.bootstrap?.scheduler?.jobs` (already loaded at `serve.ts:881-889,966`) joined against `appRt.config.scheduler.jobs`. Hand-update `apps/cli/schemas/spur-config.schema.json:118-148` (hand-written, NOT generated) and rebuild `apps/cli` bundle for `EMBEDDED_SPUR_SCHEMAS`.
- **No cron library / no `previousCronTime` in `ts-infra`:** Verified `ts-infra/dist/scheduler/cron.js` is not exported and only computes `nextCronTime` (strictly after current minute), and no third-party cron package exists in the repo → implement a small pure local 5-field `previousCronTime(cron, nowMs, maxLookbackMs)` in `packages/app/src/services/scheduler-misfire.ts` matching `ts-infra`'s exact grammar, scanning backward **inclusive** of the current minute (`Math.floor(nowMs / 60_000) * 60_000`), and skipping `intervalMinutes` jobs.
- **Single-flight dedupe premise fix:** Verified `exclusiveKey` (`serve.ts:407`) is ONLY an in-process `'history-daily'` cross-kind lock, NOT occurrence dedupe → combine (1) a new `packages/domain/src/db.ts` DAO query (`findLatestSchedulerCustomJobInWindow`) checking `created_at >= prevOccurrenceMs` AND (2) DB-level single-flight enqueue backed by `queue_jobs_scheduler_custom_active_unique` + `isSchedulerCustomActiveConflict(error)` (`scheduler-custom-job-service.ts:52-57`).
- **Event catalog 2-way parity gate:** Verified `packages/app/tests/services/event-names.test.ts:576-606` enforces strict 2-way parity between `SYSTEM_EVENT_NAMES` and `docs/design/event-tracking.md` §11 (`:302`) → MUST add `scheduler.job.misfire` to BOTH `packages/app/src/services/event-names.ts` AND `docs/design/event-tracking.md` §11.
- **`config/config.example.yaml` contents:** Verified `config/config.example.yaml:41-74` has `daily-improvement-review` (`3 5 * * *`) and `history-refresh`, NOT `database-daily-maintenance` → set `misfireWindowMs: 43200000` (12h) on `daily-improvement-review` + `database-daily-maintenance` in `.spur/config.yaml`, and on `daily-improvement-review` in `config/config.example.yaml`.

### Requirements

- [ ] R1. Add optional `misfireWindowMs: z.number().int().positive().optional()` to `bootstrapSchedulerJobSchema` in `packages/config/src/index.ts` and hand-written `apps/cli/schemas/spur-config.schema.json:118-148`, set `misfireWindowMs: 43200000` (12 h) on `daily-improvement-review` and `database-daily-maintenance` in `.spur/config.yaml` and on `daily-improvement-review` in `config/config.example.yaml`, and update `docs/design/server-contracts.md` §5.2.
- [ ] R2. Implement pure 5-field `previousCronTime(cron, nowMs, maxLookbackMs)` in `packages/app/src/services/scheduler-misfire.ts` (matching `ts-infra`'s cron grammar, scanning back inclusive of current minute, skipping `intervalMinutes` jobs) and DAO helper `findLatestSchedulerCustomJobInWindow(db, name, sinceMs)` in `packages/domain/src/db.ts`; register `scheduler.job.misfire` in `packages/app/src/services/event-names.ts` (`BASE_CATALOG` + `SYSTEM_EVENT_PRESENTERS`) and `docs/design/event-tracking.md` §11.
- [ ] R3. Export `reconcileSchedulerMisfires(...)` (with injectable `nowMs` clock) in `apps/server/src/serve.ts` and invoke it in `startJobQueueWorker()` right after `jobWorker.start()` (`serve.ts:1421`, gated on `scheduler !== undefined && !shuttingDown`), joining `ctx.spurConfig?.bootstrap?.scheduler?.jobs` (`misfireWindowMs`) against `appRt.config.scheduler.jobs`, enqueuing at most one catch-up job via the DB-unique `SCHEDULER_CUSTOM_JOB` + `isSchedulerCustomActiveConflict` path when no `pending`/`processing`/`completed` or non-orphan `failed` row exists at `created_at >= prevOccurrenceMs`, emitting `scheduler.job.misfire`, adding deterministic tests in `apps/server/tests/serve.test.ts` + `packages/app/tests/services/scheduler-misfire.test.ts`, and rebuilding `apps/cli` bundle.

**Out of scope / Non-goals:** Replacing `@gobing-ai/ts-infra`'s scheduler; adding misfire catch-up for `intervalMinutes` jobs; replaying multiple missed occurrences (always coalesces to at most 1 catch-up run).

### Acceptance Criteria

- [ ] AC1 — Server boot catches up a missed daily cron occurrence at most once (req: R1, R2)
- [ ] AC2 — Already-executed or overlapping ticks are never duplicated on restart (req: R3)

### Q&A

- **Closed decision (1616-Q1):** A `status = 'failed'` row inside the window blocks catch-up UNLESS `last_error` is the orphan-termination marker (`'Process terminated: server restarted while job was in flight'`), avoiding restart retry storms while recovering interrupted in-flight runs.
- **Closed decision (1616-Q2):** Read `misfireWindowMs` from `ctx.spurConfig.bootstrap.scheduler.jobs` joined by `name` (avoiding any `@gobing-ai/ts-infra` release dependency).
- **Closed decision (1616-Q3):** Set `misfireWindowMs: 43200000` (12 h) on `daily-improvement-review` (+ `database-daily-maintenance` in `.spur/config.yaml`); leave high-frequency jobs (`history-refresh`, `agent-usage-refresh`) unset.

### Design

- **WHAT / WHY / WHERE:** Recover missed daily cron occurrences after overnight downtime without backlog storms, duplicate enqueues, or crash-restart retry loops.
- **Frozen names & contracts:**
  - Config key: `bootstrap.scheduler.jobs[].misfireWindowMs` (positive integer milliseconds; omitted = no catch-up). Recommended daily value: `43200000` (12 h, strictly < 24 h daily cycle).
  - Pure helper: `packages/app/src/services/scheduler-misfire.ts` exporting `previousCronTime(cron: string, nowMs: number, maxLookbackMs: number): number | null` (5-field `*`, `*/N`, comma lists, non-wrapping ranges `a-b`, `dow 7 -> 0`, OR semantics when both `dom` and `dow` restricted, local wall-clock time).
  - DAO helper (`packages/domain/src/db.ts`, re-exported via `packages/domain/src/index.ts`): `findLatestSchedulerCustomJobInWindow(db, name, sinceMs): { id: string; status: string; created_at: number; last_error: string | null } | null` querying `WHERE type = 'scheduler.custom' AND json_extract(payload, '$.name') = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1`.
  - Boot reconciliation: `export async function reconcileSchedulerMisfires(opts): Promise<MisfireReport>` in `apps/server/src/serve.ts`, called once inside `startJobQueueWorker()` right after `await jobWorker.start()` (`:1421`) so `failOrphanedProcessingJobs` (`:1406`) has already run.
  - Event: `scheduler.job.misfire` in `packages/app/src/services/event-names.ts` (`fields: ['name', 'scheduledFor', 'delayMs', 'misfireWindowMs', 'jobId']`) + matching row in `docs/design/event-tracking.md` §11.
- **Algorithm / Failed-row policy:**
  1. For each `job` in `appRt.config.scheduler.jobs` that has `job.cron` AND matching `misfireWindowMs > 0` in `spurConfig.bootstrap.scheduler.jobs`:
  2. Compute `prev = previousCronTime(job.cron, nowMs, misfireWindowMs)`. If `prev === null`, continue.
  3. Query `latest = findLatestSchedulerCustomJobInWindow(db, job.name, prev)`.
  4. Skip if `latest !== null` AND (`latest.status !== 'failed'` OR `latest.last_error !== 'Process terminated: server restarted while job was in flight'`). This prevents crash-restart retry loops on a deterministically failing command while allowing recovery if the server crashed mid-flight.
  5. Enqueue via `queue.enqueue(SCHEDULER_CUSTOM_JOB, { name: job.name, command: job.command, ...(historyProducerExclusiveKeyFor(job.command) && { exclusiveKey }) }, { maxRetries: 1 })`, catching `isSchedulerCustomActiveConflict(err)` as a clean no-op; on enqueue success emit `scheduler.job.misfire`.
- **Anti-patterns (do NOT implement):** Do NOT rely on `appRt.config.scheduler.jobs` carrying `misfireWindowMs` (`ts-infra` strips it); do NOT add a third-party cron npm dependency; do NOT omit the `docs/design/event-tracking.md` §11 row (`event-names.test.ts` fails); do NOT rely on `exclusiveKey` for non-history jobs.
- **Primary file targets:** `packages/config/src/index.ts`, `apps/cli/schemas/spur-config.schema.json`, `.spur/config.yaml`, `config/config.example.yaml`, `packages/domain/src/{db,index}.ts`, `packages/app/src/services/{scheduler-misfire,event-names}.ts`, `packages/app/src/index.ts`, `apps/server/src/serve.ts`, `docs/design/{event-tracking,server-contracts}.md`, `packages/app/tests/services/{scheduler-misfire,event-names}.test.ts`, `apps/server/tests/serve.test.ts`, `apps/cli/tests/config/`.
- **Dependencies:** Depends on `1615` (which introduces `bootstrapSchedulerJobSchema`).

### Plan

- [ ] R1: Add `misfireWindowMs` to `bootstrapSchedulerJobSchema` (`packages/config/src/index.ts`) and `apps/cli/schemas/spur-config.schema.json`, enable `43200000` in `.spur/config.yaml` and `config/config.example.yaml`, update `docs/design/server-contracts.md` §5.2, and verify config-schema parity tests.
- [ ] R2: Write failing tests for `previousCronTime` (`packages/app/tests/services/scheduler-misfire.test.ts`), `findLatestSchedulerCustomJobInWindow`, and `scheduler.job.misfire` (`event-names.test.ts`); implement `scheduler-misfire.ts`, `db.ts` DAO helper, `event-names.ts` catalog/presenter, and `docs/design/event-tracking.md` §11.
- [ ] R3: Write failing tests in `apps/server/tests/serve.test.ts` for `reconcileSchedulerMisfires` (missed daily tick catches up once, exact-minute boundary `05:00:15`, already-completed skip, non-orphan failed skip, orphan-terminated recovery, active conflict skip, `intervalMinutes` skip, high-frequency unset opt-out).
- [ ] R3: Implement `reconcileSchedulerMisfires` and wire it into `startJobQueueWorker()` in `apps/server/src/serve.ts`.
- [ ] Rebuild `apps/cli` bundle (`build:bundle`) and run `packages/config/tests/`, `packages/domain/tests/`, `packages/app/tests/services/{scheduler-misfire,event-names}.test.ts`, `apps/server/tests/serve.test.ts`, and `apps/cli/tests/config/`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
