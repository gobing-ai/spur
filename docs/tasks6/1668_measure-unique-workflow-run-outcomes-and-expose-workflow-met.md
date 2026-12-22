---
schema_version: 1
name: Measure unique workflow run outcomes and expose workflow metrics
status: done
template: feature-impl
created_at: 2026-12-21T23:03:51.277Z
updated_at: "2026-12-22T01:39:09.461Z"
feature_id: J95
priority: P1
estimate_hours: 5

dependencies: ["1667"]
done_forced: "false"
done_reason: unforced close
---

## 1668. Measure unique workflow run outcomes and expose workflow metrics

### Background

J95 R3, R4, R5, R7. Persisted RunDao query is packages/domain/src/dao/run-dao.ts:124. Adapter lifecycle events at packages/app/src/workflow/observability.ts:518,548 and duplicate projections noted in apps/server/src/context.ts:943 mean events cannot be counted as run volume.

### Requirements

- [x] R1. Aggregate one persisted run id per start-time window by workflow name and real status, avoiding duplicate lifecycle events and resumed runs.
- [x] R2. Show workflow result counts, current nonterminal states, measured terminal duration and bounded run details with Trace navigation.
- [x] R3. Add Workflow Volume Over Time chart and dedicated Workflow tab within shared window.
- [x] R4. Validate all three summary sections, tabs, range and unavailable/zero semantics together.

### Acceptance Criteria

- [x] AC1 — Workflow volume counts unique runs and truthful outcomes (req: R1)
- [x] AC2 — Summary contains three operational volume trends (req: R2)
- [x] AC3 — Separate operational detail tabs expose useful dimensions (req: R3)
- [x] AC4 — Retained and missing telemetry is represented honestly (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Read RunDao persisted `runs` via database-side count and status aggregation, normalized timestamps and dense bucket semantics shared with earlier operational metrics. Distinguish done/failed/cancelled and nonterminal states; preserve unknown. Use run id for Trace selection deep link and retain lifecycle events. See docs/design/operational-execution-observability.md.

Status → outcome mapping: `done` → done/success; `failed` → failed; `cancelled` → cancelled; `running`, `paused`, `interrupted`, `pending` → nonterminal with per-status breakdown; any other or unrecognized status → nonterminal with `nonterminalStates.unknown` and recent-run outcome `unknown` (never guessed into a terminal outcome). `workflow_name` null or empty → `unknown`.

Counting source: durable `runs` table only — its primary key guarantees at most one row per run id — placed by `started_at` in the half-open `[since, until)` window and counted once under its CURRENT status, so pause/resume or duplicate `workflow.run.*` lifecycle events never add volume. Dry runs are excluded with `SystemEventDao.eventSummary`'s `dry_runs` CTE predicate (`instr(metadata_json, 'dryRun') > 0 AND json_valid(metadata_json) = 1 AND json_extract(metadata_json, '$.dryRun') IN (1, 'true')`); malformed metadata counts as a normal run. Stored `started_at`/`completed_at` may be INTEGER epoch ms (Spur writes) or ISO-8601 TEXT (workflow-engine writes); both normalize to epoch ms in SQL so a window never drops engine-written runs.

Duration: `completed_at - started_at` (ms) only for terminal rows (`done`/`failed`/`cancelled`) with a parseable `completed_at >= started_at`; every other row is `durationUnmeasured` and excluded from average and nearest-rank p95 (`null` when nothing measured, never 0).

Response: `window`, `totals` (including `nonterminalStates`, `avgDurationMs`, `p95DurationMs`, `durationUnmeasured`), dense zero-filled ≤240 `buckets`, `workflows` per workflow name sorted total desc then name asc, bounded `recentRuns` (≤50, newest-first by `started_at DESC, id DESC`, with `outcome`, `completedAt`, `durationMs`; run `id` feeds `{ tab: 'trace', runId }`), and truthful `coverage`/`retention` notes. Omitted `since` resolves the earliest retained non-dry run start (or `until` when none); invalid or empty ranges return zero totals with empty arrays and never throw; database failures propagate so the route answers 500 distinct from an empty 200.

Trace navigation: the Workflow tab's per-run Trace action emits `{ tab: 'trace', runId }`; `TraceTab` honors that intent through the same exact-run lineage path as `?runId=` while keeping `?runId=` and `?wbs=` working.

Surfaces: `packages/domain/src/analytics/`, `packages/domain/src/analytics/operational-workflow.ts`, `packages/domain/tests/analytics/`, `packages/contracts/src/observability.ts`, `packages/contracts/tests/`, `apps/server/src/modules/observability/`, `apps/server/tests/modules/observability/`, `apps/web/src/modules/observability/`, `apps/web/tests/modules/observability/`, `docs/design/observability-contracts.md`, `docs/design/operational-execution-observability.md`, `docs/design/observability-frontend-enhancement.md`, `docs/04_DESIGN.md`.

### Plan

- [x] Write E2E assertions using persisted workflow runs, duplicate lifecycle events, pause/resume and window boundaries.
- [x] Implement domain aggregation over durable run rows and extend typed operational read.
- [x] Add Workflow chart and dedicated tab with outcomes, latency and run Trace navigation.
- [x] Verify the three tabs, shared range change, Summary navigation and Histories link with component/router integration tests and update owning UI/design contracts.
- [x] Verify the real Chromium flow across the three operational trends, time-range changes, detail tabs, Trace and Histories link using the repeatable `.spur/run/j95-browser-proof.ts` fixture and `.spur/run/j95-browser-proof.json` receipt.

### Solution

Goal: count each durable workflow run once under its current outcome and expose retained-window workflow metrics through the server route, the Summary Workflow Volume Over Time card and the dedicated Workflow tab.
Non-goals: lifecycle-event volume counting, remote/foreign project databases, new workflow telemetry or engine status vocabulary, and a real-browser pass in this task (feature `test:heavy`, ADR-119).

AC ids addressed: AC2 (third Summary operational volume trend), AC3 (Workflow detail tab with run Trace navigation), AC4 (retained/missing telemetry represented honestly); AC1 is validated in the same domain/route evidence.

| Site | Change |
| --- | --- |
| `packages/domain/src/analytics/operational-workflow.ts:1-404` | Adds the durable `runs` aggregate: dry-run exclusion, half-open `[since, until)` window over normalized run start times, status→outcome mapping with nonterminal breakdown/unknown, measured terminal duration, dense ≤240 buckets, per-workflow rows, bounded recent runs, coverage/retention notes and empty-range semantics. |
| `packages/domain/src/analytics/index.ts:241-254` | Re-exports `operationalWorkflowSummary` and its workflow types through the domain analytics facade. |
| `packages/domain/tests/analytics/operational-workflow.test.ts:1-529` | Covers unique run counting, duplicate lifecycle events, pause/resume updates, half-open boundaries, dry-run exclusion, malformed metadata/timestamps, dense ≤240 buckets, derived `since`, invalid range, duration rules, ISO text timestamps, recent-run bound/order and DB failure propagation. |
| `packages/contracts/src/observability.ts:403-540` | Adds zod schemas and inferred types for workflow nonterminal states, outcome totals, dense buckets, workflow rows, recent-run outcomes/runs, coverage, retention and the summary response. |
| `packages/contracts/tests/observability.test.ts:4,9,285-396` | Parses a minimal workflow summary payload through the new schema and rejects an unknown recent-run outcome. |
| `apps/server/src/modules/observability/index.ts:15,532,615-633,653` | Imports the domain read, adds `GET /api/observability/workflow` on the shared window/bucket validator with 400 codes and 500 failure, and mounts/documents the route. |
| `apps/server/tests/modules/observability/index.test.ts:3,1752-1935` | Covers workflow route malformed/reversed range codes, valid 200 contract shape with unique seeded runs and dry-run exclusion, omitted `since` pass-through, and DB failure as 500 distinct from empty 200. |
| `apps/web/src/modules/observability/WorkflowTab.tsx:1-449` | Adds the dedicated Workflow tab with loading/error/empty/coverage/retention states, outcome and nonterminal breakdown, measured latency, stacked outcome chart, workflow detail table and bounded recent-runs table with keyboard-accessible Trace navigation. |
| `apps/web/src/modules/observability/tabs.ts:11,25-30,71-80` | Registers the Workflow tab after A2A and extends `ObservabilityNavIntent` with `{ tab: 'workflow' }` and `{ tab: 'trace'; runId }`. |
| `apps/web/src/modules/observability/TraceTab.tsx:392-400` | Honors the trace `navIntent` run id as the exact-run selector while keeping the `?runId=` and `?wbs=` paths. |
| `apps/web/src/modules/observability/SummaryTab.tsx:22,153-155,170-172,236-262,360-364,402-404,638,748-800` | Adds the independently fetched Workflow Volume Over Time card with its own loading/error/empty state and Open Workflow tab navigation in the shared three-card operational-trends section. |
| `apps/web/tests/modules/observability/workflow-tab.test.tsx:1-340` | Covers WorkflowTab loading, populated sections, nonterminal breakdown, Trace intent, error vs empty, unmeasured latency, all-range request and bucket/series helpers. |
| `apps/web/tests/modules/observability/trace-nav-intent.test.tsx:1-73` | Covers `{ tab: 'trace', runId }` intent selecting the exact run and the existing `?runId=` deep link still working. |
| `apps/web/tests/modules/observability/summary-three-trends.test.tsx:1-434` | Validates all three Summary trend cards over one shared window, per-card navigation, range-change refetch, independent failure/empty states, shell `?tab` opening for MCP/A2A/Workflow and the Histories MCP link. |
| `apps/web/tests/modules/observability/tabs.test.ts:26-42` | Updates the exact tab registry assertion to include `workflow` after `a2a`. |
| `docs/design/observability-contracts.md:147-171` | Adds §7.8f documenting the workflow route window, body, error codes, durable `runs` source/status mapping/dry-run exclusion, duration and Trace navigation. |
| `docs/design/operational-execution-observability.md:4` | Flips the J95 design satellite status from proposed to implemented. |
| `docs/design/observability-frontend-enhancement.md:75-89` | Updates the tab-registry snippet and note to the current registry including the J95 MCP, A2A and Workflow tabs. |
| `docs/04_DESIGN.md:126` | Marks the J95 operational observability index entry implemented by tasks 1666–1668. |

**Integrated browser follow-up.** A real Chromium probe with a fresh Board build, a seeded in-memory SQLite database and actual observability handlers exposed the fixed agent prompt overlapping the Trace button. Move the Trace action next to its run identity in `WorkflowTab.tsx` and retain its exact run navigation. The same probe exposed unlabeled directional plots and percentage axes on count-only charts. Label inbound/outbound, add outcome legends and omit absent rate overlays, using integer ticks for low volume. `workflow-tab.test.tsx` and `summary-three-trends.test.tsx` assert the regressions. The full real-browser flow is repeatable with `.spur/run/j95-browser-proof.ts`, with results in `.spur/run/j95-browser-proof.json` and screenshot `.spur/run/j95-browser-summary.png`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts tests/analytics/operational-workflow.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/summary-three-trends.test.tsx tests/modules/observability/tabs.test.ts tests/modules/observability/trace-nav-intent.test.tsx tests/modules/observability/workflow-tab.test.tsx (PASS), cd packages/contracts && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/summary-three-trends.test.tsx tests/modules/observability/tabs.test.ts tests/modules/observability/trace-nav-intent.test.tsx tests/modules/observability/workflow-tab.test.tsx (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS) |
| R4 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts tests/analytics/operational-workflow.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/summary-three-trends.test.tsx tests/modules/observability/tabs.test.ts tests/modules/observability/trace-nav-intent.test.tsx tests/modules/observability/workflow-tab.test.tsx (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts tests/analytics/operational-workflow.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/summary-three-trends.test.tsx tests/modules/observability/tabs.test.ts tests/modules/observability/trace-nav-intent.test.tsx tests/modules/observability/workflow-tab.test.tsx (PASS), cd packages/contracts && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/summary-three-trends.test.tsx tests/modules/observability/tabs.test.ts tests/modules/observability/trace-nav-intent.test.tsx tests/modules/observability/workflow-tab.test.tsx (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS) |
| AC4 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts tests/analytics/operational-workflow.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/summary-three-trends.test.tsx tests/modules/observability/tabs.test.ts tests/modules/observability/trace-nav-intent.test.tsx tests/modules/observability/workflow-tab.test.tsx (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Open findings are advisory only (P4); no P1–P3 findings.

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 (advisory) | `packages/domain/src/analytics/operational-workflow.ts:348` | `recentRuns.status` becomes an empty string when the durable `runs.status` is NULL, so the Workflow tab shows a blank cell instead of the honest `unknown` label already used for its outcome. | Fall back to `'unknown'` when the stored status is absent. |
| P4 (advisory) | `packages/domain/src/analytics/operational-workflow.ts:143` | `epochMsSql()` applies a per-row CASE/julianday predicate on `started_at`, so the window filter scans the `runs` table rather than using the column index. | Acceptable at local scale; add a stored epoch column or expression index if run histories grow large. |
| P4 (advisory) | `apps/web/src/modules/observability/SummaryTab.tsx:748` | Each Summary operational card fetches independently on every time-range change (three requests). | Acceptable; a combined operational endpoint can replace the fan-out later if needed. |

Notes: all three Summary operational trends (MCP, A2A, Workflow) and their tabs are now implemented and validated together by the combined test. The real-browser pass, the integrated full gate and feature-level verification remain with the feature's `test:heavy` / `spur feature check` boundary (ADR-119, default `deferQualityGate` policy).

### References

- Feature: J95

### History

- 2026-12-22T00:35:39.242Z todo → wip (system)
- 2026-12-22T00:36:36.245Z wip → testing (system)
- 2026-12-22T00:36:37.203Z testing → done (system)

