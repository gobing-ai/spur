---
schema_version: 1
name: Auto-warm registered projects with configured scheduler jobs on gateway startup
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.676Z
updated_at: "2026-12-17T23:12:28.092Z"
feature_id: A22
priority: P1
tags:
  - scheduler
  - gateway
  - reliability
estimate_hours: 3

---

## 1615. Auto-warm registered projects with configured scheduler jobs on gateway startup

### Background

Because the project gateway spawns per-project `spur self serve` processes lazily on first HTTP request, any registered project whose server stopped overnight (e.g. spur-new shutting down at 23:01 and not restarting until 08:30) misses all overnight cron ticks such as daily-improvement-review (05:00) and database-daily-maintenance (04:30).

### Requirements

- [ ] R1. On gateway startup (`apps/server/src/gateway.ts` / `packages/app/src/services/project-gateway.ts` + CLI gateway runner), inspect registered local projects via `loadProjectConfig` and asynchronously warm (`ensureUpstream`) any project whose `bootstrap.scheduler.jobs` is non-empty.
- [ ] R2. Make startup auto-warming non-blocking and failure-isolated per project (one unhealthy project logs a structured `GatewayEvent` without blocking gateway readiness or other projects).
- [ ] R3. Add regression tests proving scheduled projects auto-warm on gateway start while projects without scheduled jobs stay lazy.

### Acceptance Criteria

- [ ] AC1 — Gateway auto-warms registered projects with configured scheduler jobs on startup (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Reuse existing `GatewayDeps.listProjects`, `loadProjectConfig`, and `ensureUpstream` (already wired on `GatewayDeps`!) in a bounded startup sweep after the gateway listener binds.
- **Verification:** `packages/app/tests/services/project-gateway.test.ts` and `apps/cli/tests/commands/serve-gateway.heavy.test.ts`.

### Plan

- [ ] Write failing tests in `project-gateway.test.ts` for startup auto-warming of scheduled projects vs lazy unscheduled projects.
- [ ] Implement bounded, failure-isolated auto-warm helper in `project-gateway.ts` and wire it in `apps/server/src/gateway.ts`.
- [ ] Run gateway test suites and verify `spur self status` reflects warmed servers.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
