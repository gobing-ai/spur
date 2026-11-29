---
schema_version: 1
name: External jobs server read endpoint and Board Observability view
status: todo
template: feature-impl
created_at: 2026-11-29T00:51:53.973Z
updated_at: "2026-11-29T01:11:18.836Z"
feature_id: D93
priority: P2
tags:
  - board
  - server
  - job.await
estimate_hours: 5

dependencies: ["1479"]
---

## 1480. External jobs server read endpoint and Board Observability view

### Background

Implements: R11 — The Board Observability view lists runs waiting on external jobs with a cancel affordance; R12 — Downstream Board modules read waiting external jobs from the server API; R13 — The job.await surface is documented in its owning design satellite before release.

Design authority: docs/design/external-jobs.md §3.4 Server / Board, §4; root DESIGN.md for UI.

**Refine corrections (2026-11-28)**
- "Cancel control calls the existing run-cancel route" → no HTTP run-cancel route exists; cancel is exposed only as MCP `sp_workflow_cancel` (`apps/server/src/modules/mcp/tools-workflow.ts:125`) → this task adds `runsContract.cancel` (`POST /runs/{runId}/cancel`).
- Endpoint path `/api/workflow-runs/external-jobs` → contract paths are relative to the `/api` server (`apps/server/src/openapi.ts:19`) and the runs contract uses `/runs/...` (`packages/contracts/src/runs.ts:106`) → `GET /runs/external-jobs`.

### Requirements

- [ ] R1. `runsContract.externalJobs` — `GET /runs/external-jobs?status=active|all` (default `active` = non-terminal records) returns `{ items: (externalJobView & {runId, workflow, runStatus})[] }`, newest `submittedAt` first, capped at 200; served by the Hono runs module; read-only.
- [ ] R2. `runsContract.cancel` — `POST /runs/{runId}/cancel` delegates to `WorkflowAppService.cancel` and returns `WorkflowCancelResult` (incl. `externalCancels`); 404 when `status: 'not_found'`; behind the same gateway bearer guard as the other project routes.
- [ ] R3. Board Observability gets an "External jobs" view listing provider, job id, node, state, progress, elapsed and run link, with a cancel button (confirm step) calling R2 and refreshing the list; empty and error states per root `DESIGN.md`.
- [ ] R4. `docs/design/external-jobs.md` is promoted to `status: implemented` with the shipped shapes, ADR-154 to Accepted, and the `docs/04_DESIGN.md` index row stays.

Out of scope: cross-run storage table (D94); downstream Board modules themselves (they consume R1); websockets/live push (the view polls on the existing Observability refresh).

### Acceptance Criteria

- [ ] AC1 — The Board Observability view lists runs waiting on external jobs with a cancel affordance
- [ ] AC2 — Downstream Board modules read waiting external jobs from the server API
- [ ] AC3 — The job.await surface is documented in its owning design satellite before release

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:11:18.835Z

- **Q: Add an HTTP cancel route?** Closed: yes, required by R11; part of the operator-consented D93 surface (design gate approved 2026-11-28).
- **Q: Live push?** Closed: no; polling on existing Observability refresh. Deferred.

### Design

**WHAT/WHY.** One read endpoint hides storage (run metadata today, possibly a table in D94) so Board modules do not couple to `metadata_json`. A cancel route is required for the Board affordance; it reuses `WorkflowAppService.cancel` so HTTP, CLI and MCP share one cancel owner.

**Frozen names.** `runsContract.externalJobs`, `runsContract.cancel` in `packages/contracts/src/runs.ts`; app query `listExternalJobs(db, {status, limit})` in `packages/app/src/workflow/external-job-store.ts` (scans runs whose `metadata_json` has `externalJobs` via `json_extract(...) IS NOT NULL`; ponytail: full scan bounded by limit, index/table in D94); handlers in the existing server runs module; Board `apps/web/src/modules/observability/ExternalJobsTab.tsx` registered in `tabs.ts`.

**Route order.** `/runs/external-jobs` (two segments) cannot collide with `/runs/{runId}/progress` (three) — but register it before any future `/runs/{runId}` GET.

**Security.** Cancel is a mutation: same bearer guard as project routes; never unauthenticated on the gateway. Response carries no argv or env.

**Anti-patterns.** Do not extend `/api/jobs` (that lists `queue_jobs`, a different lifecycle). Do not let the web app read run metadata directly. No new UI tokens — use root `DESIGN.md` components.

**Dependencies.** Assumes from 1479: `externalJobViewSchema`, `WorkflowCancelResult.externalCancels`; from 1478: `readExternalJobs`. Last task in D93; leaves doc promotion done.

### Plan

- [ ] Contract entries + `listExternalJobs` with in-memory SQLite test (active filter, ordering, cap) (R1)
- [ ] Server handlers + `apps/server/tests` cases: list, cancel ok, cancel 404, unauthenticated cancel rejected on gateway (R1, R2)
- [ ] `ExternalJobsTab.tsx` + tab registration + web test (R3)
- [ ] Browser check of list, cancel confirm, empty state; screenshot path in Testing (R3)
- [ ] Doc promotion: satellite status/shapes, ADR-154 Accepted (R4)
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
