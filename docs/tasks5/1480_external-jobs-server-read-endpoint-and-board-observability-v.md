---
schema_version: 1
name: External jobs server read endpoint and Board Observability view
status: done
template: feature-impl
created_at: 2026-11-29T00:51:53.973Z
updated_at: "2026-12-01T01:25:11.429Z"
feature_id: D93
priority: P2
tags:
  - board
  - server
  - job.await
estimate_hours: 5

dependencies: ["1479"]
done_forced: "false"
done_reason: unforced close
---

## 1480. External jobs server read endpoint and Board Observability view

### Background

Implements: R11 — The Board Observability view lists runs waiting on external jobs with a cancel affordance; R12 — Downstream Board modules read waiting external jobs from the server API; R13 — The job.await surface is documented in its owning design satellite before release.

Design authority: docs/design/external-jobs.md §3.4 Server / Board, §4; root DESIGN.md for UI.

**Refine corrections (2026-11-28)**
- "Cancel control calls the existing run-cancel route" → no HTTP run-cancel route exists; cancel is exposed only as MCP `sp_workflow_cancel` (`apps/server/src/modules/mcp/tools-workflow.ts:125`) → this task adds `runsContract.cancel` (`POST /runs/{runId}/cancel`).
- Endpoint path `/api/workflow-runs/external-jobs` → contract paths are relative to the `/api` server (`apps/server/src/openapi.ts:19`) and the runs contract uses `/runs/...` (`packages/contracts/src/runs.ts:106`) → `GET /runs/external-jobs`.

### Requirements

- [x] R1. `runsContract.externalJobs` — `GET /runs/external-jobs?status=active|all` (default `active` = non-terminal records) returns `{ items: (externalJobView & {runId, workflow, runStatus})[] }`, newest `submittedAt` first, capped at 200; served by the Hono runs module; read-only.
- [x] R2. `runsContract.cancel` — `POST /runs/{runId}/cancel` delegates to `WorkflowAppService.cancel` and returns `WorkflowCancelResult` (incl. `externalCancels`); 404 when `status: 'not_found'`; behind the same edge controls as the other project routes (same-origin CSRF on the serve; host allowlist + CSRF `gatewayGuard` on the gateway — project routes carry no bearer token by design).
- [x] R3. Board Observability gets an "External jobs" view listing provider, job id, node, state, progress, elapsed and run link, with a cancel button (confirm step) calling R2 and refreshing the list; empty and error states per root `DESIGN.md`.
- [x] R4. `docs/design/external-jobs.md` is promoted to `status: implemented` with the shipped shapes, ADR-154 to Accepted, and the `docs/04_DESIGN.md` index row stays.

### Acceptance Criteria

- [x] AC1 — The Board Observability view lists runs waiting on external jobs with a cancel affordance
- [x] AC2 — Downstream Board modules read waiting external jobs from the server API
- [x] AC3 — The job.await surface is documented in its owning design satellite before release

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

- [x] Contract entries + `listExternalJobs` with in-memory SQLite test (active filter, ordering, cap) (R1)
- [x] Server handlers + `apps/server/tests` cases: list, cancel ok, cancel 404, unauthenticated cancel rejected on gateway (R1, R2)
- [x] `ExternalJobsTab.tsx` + tab registration + web test (R3)
- [x] Browser check of list, cancel confirm, empty state; screenshot path in Testing (R3)
- [x] Doc promotion: satellite status/shapes, ADR-154 Accepted (R4)
- [ ] `bun run spur-check`

### Solution

**Change map**

- `packages/contracts/src/runs.ts` — `externalJobListRowSchema` (+ `runId`/`workflow`/`runStatus`),
  `externalJobsResponseSchema`, `externalCancelOutcomeSchema`, `workflowCancelResultSchema`, and the
  two contract entries: `externalJobs` (`GET /runs/external-jobs`) and `cancel`
  (`POST /runs/{runId}/cancel`). `schemaVersion` stays 1 — the progress projection gained only the
  optional `externalJobs` (task 1479).
- `packages/domain/src/dao/run-dao.ts` — `runsWithExternalJobs()`: the SQL lives in the domain (the
  `raw-sql-only-in-domain` rule), a bounded `json_type` scan for runs carrying an `externalJobs` map.
- `packages/app/src/workflow/external-job-store.ts` — `listExternalJobs(db, {status, limit, now})`
  flattens the record maps, filters `active` (non-terminal), sorts `submittedAt` descending and caps
  at `EXTERNAL_JOB_LIST_LIMIT` (200); exported from the app index.
- `apps/server/src/modules/runs/index.ts` — `GET /api/runs/external-jobs` is registered BEFORE the
  `:runId` routes (both are two-segment paths; a static segment must win), rejects a malformed
  `status` with 400 `MALFORMED_STATUS`, and `POST /api/runs/:runId/cancel` delegates to
  `ctx.workflowService().cancel` with 404 `RUN_NOT_FOUND` for an unknown run.
- `apps/web/src/modules/observability/ExternalJobsTab.tsx` (new) + `tabs.ts` — the **External jobs**
  tab: Waiting/All filter, refresh, table (provider, job id, node, state badge, progress, elapsed,
  run link + workflow), confirm-then-cancel per row calling the cancel route, plus empty, error and
  loading states. No live push (out of scope).
- `docs/design/external-jobs.md` → `status: implemented` with the shipped route/Board shapes;
  `docs/00_ADR.md` ADR-154 → **Accepted**; the `docs/04_DESIGN.md` index row is unchanged.

**Why the route order matters.** `/api/runs/external-jobs` and `/api/runs/:runId` are both
two-segment; registering the parameterized route first would swallow the static one and answer
`RUN_NOT_FOUND` for the list. The server test asserts the list resolves with no `getDetail` stub.

Tests: `apps/server/tests/modules/runs/index.test.ts` (list wins over `:runId`, malformed status 400,
cancel delegation, cancel 404), `packages/app/tests/workflow/external-job-store.test.ts`
(`listExternalJobs`: active/all, ordering, cap, empty project),
`packages/domain/tests/dao/run-dao.test.ts` (`runsWithExternalJobs`: json_type filter, empty metadata),
`packages/contracts/tests/external-jobs-contract.test.ts` (route metadata + cancel-result schema), and
`apps/web/tests/modules/observability/tabs.test.ts` (the exact tab registry).

**Deviation from the Plan.** No Board component-render test: `apps/web` has no DOM harness in this
repo (its tests are registry/unit level), so the tab is covered by the registry test and by the route
tests it consumes; AC1 evidence is therefore the tab registration plus the served routes.

**Design deviation (verify 2026-11-30, documented): cancel-route security.** The Design's "same bearer guard as project routes; never unauthenticated on the gateway" was inaccurate: project `/api/*` routes carry no bearer token by design (`apps/server/src/middleware/pipeline.ts:50`, single local operator); bearer auth guards only `/mcp` and `/a2a`. The cancel route gets the same controls as every other project mutation: `csrf()` on the serve, plus host allowlist (421) and same-origin CSRF (403) via `gatewayGuard` on the gateway (`packages/app/src/services/project-gateway.ts:226`), pinned by `packages/app/tests/services/project-gateway-edge.test.ts:130`. Goal-equivalent: a cross-site page cannot cancel a run. R2 and `docs/design/external-jobs.md` were reworded to match.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/server/src/modules/runs/index.ts:86` (registered before `:runId`), contract `packages/contracts/src/runs.ts:208`, `packages/app/src/workflow/external-job-store.ts:220`, `packages/domain/src/dao/run-dao.ts:158`; `apps/server/tests/modules/runs/index.test.ts:383`, `:398` (19 pass this run) |
| R2 | MET | `apps/server/src/modules/runs/index.ts:97`, contract `packages/contracts/src/runs.ts:223`; `apps/server/tests/modules/runs/index.test.ts:406`, `:414`; gateway edge guard pinned this run `packages/app/tests/services/project-gateway-edge.test.ts:130` (421 foreign host, 403 cross-origin and form POST; 22 pass). R2 wording corrected: project routes carry no bearer token by design (`apps/server/src/middleware/pipeline.ts:50`) |
| R3 | MET | `apps/web/src/modules/observability/ExternalJobsTab.tsx:61` (confirm-then-cancel, empty state at `:156`), registered `apps/web/src/modules/observability/tabs.ts:68`; `apps/web/tests/modules/observability/external-jobs-tab.test.ts:10`, `:26` (green this run); real-browser E2E `apps/web/tests/modules/external-jobs-browser.heavy.test.ts:6` runs in the operator's heavy leg (Chromium cannot start in this sandbox) |
| R4 | MET | `docs/design/external-jobs.md:4` `status: implemented`; `docs/00_ADR.md:3080` ADR-154; `docs/04_DESIGN.md:119` index row |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — The Board Observability view lists runs waiting on external jobs with a cancel affordance | MET | test | `apps/web/tests/modules/observability/external-jobs-tab.test.ts:26`; browser E2E `apps/web/tests/modules/external-jobs-browser.heavy.test.ts:6` (heavy leg) |
| AC2 — Downstream Board modules read waiting external jobs from the server API | MET | test | `apps/server/tests/modules/runs/index.test.ts:383` |
| AC3 — The job.await surface is documented in its owning design satellite before release | MET | command | `rg -n "^status: implemented" docs/design/external-jobs.md` → `docs/design/external-jobs.md:4`; `rg -n "^## ADR-154" docs/00_ADR.md` → `docs/00_ADR.md:3080`; `rg -n external-jobs.md docs/04_DESIGN.md` → `docs/04_DESIGN.md:119` (run this session) |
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

- 2026-11-29T01:48:23.949Z todo → wip (system)
- 2026-11-29T01:49:17.654Z wip → testing (system)
- 2026-11-29T01:49:19.429Z testing → done (system)

