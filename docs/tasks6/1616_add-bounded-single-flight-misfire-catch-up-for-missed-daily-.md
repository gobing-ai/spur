---
schema_version: 1
name: Add bounded single-flight misfire catch-up for missed daily cron jobs on serve boot
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.676Z
updated_at: "2026-12-17T23:12:28.126Z"
feature_id: A22
priority: P1
tags:
  - scheduler
  - reliability
estimate_hours: 3.5

---

## 1616. Add bounded single-flight misfire catch-up for missed daily cron jobs on serve boot

### Background

When spur self serve is down across a scheduled cron boundary (e.g. machine asleep or server stopped from 23:01 to 08:30), @gobing-ai/ts-infra's scheduler never runs the missed 05:00 daily-improvement-review tick after boot. Adding bounded single-flight misfire catch-up ensures missed daily jobs recover cleanly without backlog storms or duplicate runs.

### Requirements

- [ ] R1. Add an optional `misfireWindowMs` (or `catchUp` policy) on configured `bootstrap.scheduler.jobs` in `packages/config/src/index.ts` (and enable it for `daily-improvement-review` / `database-daily-maintenance` in `.spur/config.yaml` and `config/config.example.yaml`).
- [ ] R2. On `spur self serve` boot (after the job worker starts), compute the most recent scheduled cron occurrence for each catch-up-enabled job; if it falls within `misfireWindowMs` and no completed/running `queue_jobs` row exists for that occurrence window, enqueue exactly one catch-up job and emit a `scheduler.job.misfire` audit event in `system_events`.
- [ ] R3. Enforce idempotency and single-flight dedupe so restarts within the same window or active in-flight rows never enqueue a duplicate catch-up job, with deterministic regression tests in `apps/server/tests/serve.test.ts`.

### Acceptance Criteria

- [ ] AC1 — Server boot catches up a missed daily cron occurrence at most once (req: R1, R2)
- [ ] AC2 — Already-executed or overlapping ticks are never duplicated on restart (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Query `queue_jobs` for the latest row matching `type='scheduler.custom'` and job `name` created at/after the previous cron occurrence; reuse the existing single-flight `exclusiveKey` / occurrence dedupe seam in `apps/server/src/serve.ts`.
- **Verification:** Unit/integration tests in `apps/server/tests/serve.test.ts` covering missed-window catch-up, already-ran skip, in-flight skip, and high-frequency opt-out.

### Plan

- [ ] Add `misfireWindowMs` schema field to `packages/config/src/index.ts` and regenerate config schema if required.
- [ ] Write failing tests in `apps/server/tests/serve.test.ts` for missed daily tick catch-up and duplicate-prevention edge cases.
- [ ] Implement boot-time misfire reconciliation in `apps/server/src/serve.ts` + register `scheduler.job.misfire` in `event-names.ts`.
- [ ] Enable `misfireWindowMs` for `daily-improvement-review` in `.spur/config.yaml` / `config/config.example.yaml` and run server + config test suites.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
