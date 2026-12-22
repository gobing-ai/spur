---
schema_version: 1
name: Measure directional A2A client and server operations and expose A2A metrics
status: done
template: feature-impl
created_at: 2026-12-21T23:03:51.277Z
updated_at: "2026-12-22T00:14:05.208Z"
feature_id: J95
priority: P1
estimate_hours: 7

dependencies: ["1666"]
done_forced: "false"
done_reason: unforced close
---

## 1667. Measure directional A2A client and server operations and expose A2A metrics

### Background

J95 R2, R4, R5, R7. Inbound message intake records selected outcomes (apps/server/src/modules/a2a/index.ts:232). Native client request and stream paths are in packages/app/src/services/a2a-member-transport.ts:419; A2aMemberTransport constructs the default client at line 734. Existing intake aggregation is packages/domain/src/analytics/protocol-usage.ts:138.

### Requirements

- [x] R1. Record one inbound completion for each supported listener operation, including refusals, with stable method, direction, elapsed time and safe outcome.
- [x] R2. Record one logical outbound call on actual native client public methods and subscription establishment, across CLI and workflow/server composition roots. Internal auth refresh belongs to the same call; each polling GET counts separately.
- [x] R3. Expose A2A volume by direction/method/outcome and peer when measured, with dedicated detail tab and Summary chart.
- [x] R4. Preserve legacy intake/cancel analytics and mark earlier coverage explicitly; no sensitive payloads or raw endpoint URLs.

### Acceptance Criteria

- [x] AC1 — A2A traffic is observed by direction and method (req: R1)
- [x] AC2 — Summary contains three operational volume trends (req: R2)
- [x] AC3 — Separate operational detail tabs expose useful dimensions (req: R3)
- [x] AC4 — Retained and missing telemetry is represented honestly (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Add one cataloged a2a.request.completed event carrying only structural metadata per direction. Measure listener at supported route boundary, covering early authorization results, and native client operation outcomes after response validation; subscription measures establishment. Wire best-effort event sink through A2aMemberTransport production roots, ensuring CLI flush/persistence. Existing a2a.message.received and a2a.task.cancelled remain distinct, excluded from new counts. Extend the operational aggregation/contract and UI from MCP task. See docs/design/operational-execution-observability.md.

Outcome/status mapping (task 1667): 2xx -> success; 401/403 -> refused; other 4xx/5xx -> failed; aborted/closed request or aborted fetch -> cancelled; unrecognized -> unknown. Inbound records one `a2a.request.completed` per supported listener route completion including authorization refusals: card (`GET /a2a/members/:member/.well-known/agent-card.json`), send (`POST /a2a/message:send` and `/a2a/members/:member/message:send`), get (`GET /a2a/members/:member/tasks/:id`), cancel (`POST /a2a/members/:member/tasks/:target` `:cancel`). Spur pull-lane worker extension routes (`/a2a/members/:member/worker/{claim,heartbeat,complete}`) are excluded. Outbound: `A2aHttpClient.request()` records one event per logical public call (`card`, `send`, `get`, `cancel`) after response parsing/validation; internal token mint and the one 401 `tokenCommand` refresh belong to that call and emit nothing; each polling `get()` is its own call; `subscribe()` records connection establishment only (frames and later task outcomes emit nothing). The events sink is optional and best-effort; a throwing sink never changes the protocol outcome. Counting semantics: `operationalA2aSummary` reads retained `a2a.request.completed` rows over half-open `[since, until)`, dense <=240 buckets split by direction, rows grouped by (direction, operation, outcome, member) with measured-only latency (null when unmeasured, never 0); malformed rows or rows with no recognized direction are tolerated and never guessed into a denominator. Legacy `a2a.message.received` and `a2a.task.cancelled` rows stay unchanged, are counted only under `legacy`, and are never request counts; `protocolUsageSummary` is unchanged.

Surfaces: `apps/server/src/modules/a2a/index.ts`, `apps/server/src/modules/observability/`, `apps/server/tests/`, `packages/app/src/services/a2a-member-transport.ts`, `packages/app/src/services/event-names.ts`, `packages/app/src/services/workflow-engine-factory.ts`, `packages/app/src/index.ts`, `packages/app/tests/`, `packages/domain/src/analytics/`, `packages/domain/tests/`, `packages/contracts/src/observability.ts`, `packages/contracts/tests/`, `apps/cli/src/commands/agent/`, `apps/cli/src/system-event-ledger.ts`, `apps/cli/tests/commands/agent/`, `apps/web/src/modules/observability/`, `apps/web/tests/`, `docs/design/observability-contracts.md`, `docs/design/event-tracking.md`, `docs/design/a2a-member-transport.md`

### Plan

- [x] Extend existing A2A e2e and native client tests to cover inbound/outbound success/error, retry, polling, refused, subscribe, safe payload and telemetry failure.
- [x] Implement cataloged event and producer boundaries; audit all production transport constructors and event ledger persistence.
- [x] Extend normalized range query and additive typed response with A2A detail rows and dense directional buckets.
- [x] Add A2A chart and tab; label legacy partial coverage and errors.
- [x] Run real listener/client/CLI/domain/UI tests and event tracking checks; browser and heavy checks stay with the feature `test:heavy` suite (ADR-119); update the owning design docs (`docs/design/observability-contracts.md`, `docs/design/event-tracking.md`, `docs/design/a2a-member-transport.md`).

### Solution

Goal: count every inbound listener route completion and every logical outbound native client A2A operation once by direction, operation, outcome and optional member, and expose retained-window A2A operational metrics through the server route, Summary A2A card and dedicated A2A tab.
Non-goals: Workflow operational volume trend (task 1668); no change to MCP telemetry, existing `a2a.message.received` / `a2a.task.cancelled` events, `protocolUsageSummary`, or remote peers' storage.

AC ids addressed: AC1, AC2 (A2A Summary trend + the Summary operational-trends section; Workflow arrives in 1668), AC3, AC4.

| Site | Change |
| --- | --- |
| `packages/app/src/services/event-names.ts:553,1792-1814` | Adds the metadata-only `a2a.request.completed` catalog entry and presenter (six bounded fields, `[a2a] {direction} {operation} ok {durationMs}ms` summary, derived `outcome`). |
| `apps/server/src/modules/a2a/index.ts:368-406` | Wraps the card, send, get and cancel routes so each completion emits exactly one awaited best-effort inbound event, including 401/403 refusals, with safe member label and status code; worker extension routes stay unwrapped. |
| `apps/server/src/modules/a2a/index.ts:192` | Wires `ctx.eventBus()` as the listener continuation transport's outbound events sink. |
| `packages/app/src/services/a2a-member-transport.ts:326-395,471-568` | Adds the optional `A2aEventSink`, `recordRequest`, and single `request()` funnel recording one outbound event per logical call after parsing/validation; internal token mint/401 refresh emit nothing. |
| `packages/app/src/services/a2a-member-transport.ts:570-776,833,869` | Routes `card`/`send`/`get`/`cancel` through the funnel, records `subscribe()` connection establishment only, and adds `deps.events` to the transport constructor wiring. |
| `packages/app/src/services/workflow-engine-factory.ts:252` | Passes the workflow run's observability bus as the fleet dispatch transport's events sink. |
| `apps/cli/src/commands/agent/shared.ts:483-514,577-592,634-658,823-875` | Adds `cliA2aEvents`, threads the CLI-local bus + ledger tap through dispatch deps, doctor rows, fleet runtime and the agent loop, flushing in `finally`. |
| `apps/cli/src/commands/agent/run.ts:79-88` | Attaches the CLI-local A2A ledger around the named-member dispatch and flushes before exit. |
| `apps/cli/src/commands/agent/trace.ts:22-37,73-75` | Attaches the CLI-local A2A ledger around trace refresh and flushes in `finally`. |
| `packages/domain/src/analytics/operational-a2a.ts:1-386` | Adds `operationalA2aSummary`: half-open retained-window read, dense <=240 directional buckets, per-direction outcome+latency totals, deterministic detail rows, legacy counts, coverage and retention notes. |
| `packages/domain/src/analytics/operational-mcp.ts:110-129` | Exports the shared duration/percentile/bucket-sizing helpers reused by the A2A aggregate. |
| `packages/domain/src/analytics/index.ts:219-231` | Re-exports the A2A aggregate and its types. |
| `packages/contracts/src/observability.ts:281-398` | Adds zod schemas/types for A2A outcome counts, direction totals, buckets, rows, legacy, coverage, retention and summary. |
| `apps/server/src/modules/observability/index.ts:13,530,593-611,630` | Adds `GET /api/observability/a2a` using the shared window parser (400 timestamp/range codes, 500 on failure) and mounts it. |
| `apps/web/src/modules/observability/A2aTab.tsx:1-352` | Adds the dedicated A2A tab: loading/error/empty states, coverage+retention+legacy notes, directional totals, inbound/outbound outcome charts and detail table with em-dash latency. |
| `apps/web/src/modules/observability/tabs.ts:26,69` | Registers the A2A tab after MCP and adds the `{ tab: 'a2a' }` navigation intent. |
| `apps/web/src/modules/observability/SummaryTab.tsx:148,202-229,320-322,356-358,592-701` | Adds the operational-trends section with the independent A2A Volume Over Time card sharing the summary window, chart and Open A2A tab control. |
| `packages/app/tests/services/event-names.test.ts:583-631` | Covers catalog presence, metadata-only policy, bounded fields, presenter summary/outcome and dropped body/token/URL keys. |
| `packages/app/tests/services/a2a-http-client.test.ts:502-767` | Covers outbound success/failure/refused/cancelled/non-JSON/validation, single call with 401 refresh, per-poll get, subscribe establishment, safe payload, throwing and absent sinks. |
| `packages/app/tests/services/a2a-member-transport.test.ts:871-927` | Covers `deps.events` wiring into the default client and a throwing sink preserving the outcome. |
| `apps/server/tests/modules/a2a/routes.test.ts:940-1088` | Covers inbound success per operation, 401/403/400/404 mapping, safe payloads, legacy separation, throwing bus and excluded worker routes. |
| `apps/server/tests/modules/observability/index.test.ts:1606-1746` | Covers the A2A route 400 codes, valid shape/bucket forwarding, derived window and 500 distinct from empty 200. |
| `packages/domain/tests/analytics/operational-a2a.test.ts:50-507` | Covers dense directional buckets, half-open boundaries, rows, latency honesty, normalization, bucket cap, derived since, invalid range, malformed payload and DB failure propagation. |
| `packages/contracts/tests/observability.test.ts:208-282` | Parses a minimal operational A2A payload through the new schema. |
| `apps/cli/tests/commands/agent/a2a-telemetry-ledger.test.ts:16-80` | Proves the CLI ledger attach + flush persists an outbound event row in `system_events`. |
| `apps/web/tests/modules/observability/a2a-tab.test.tsx:110-259` | Covers A2aTab loading/populated/all-range/error/empty states, coverage/retention/legacy, charts, table and helpers. |
| `apps/web/tests/modules/observability/summary-a2a-card.test.tsx:117-244` | Covers the Summary A2A card shared window, charts, navigation, independent failure and empty state. |
| `apps/web/tests/modules/observability/tabs.test.ts:32-42` | Updates the exact tab registry assertion for A2A after MCP. |
| `docs/design/observability-contracts.md:125-145` | Documents §7.8e `GET /api/observability/a2a` (window, body, error codes, event/outcome mapping, legacy coverage, consumers). |
| `docs/design/event-tracking.md:387` | Adds the `a2a.request.completed` presenter-matrix row. |
| `docs/design/a2a-member-transport.md:303-340` | Documents the outbound measurement boundary, construction roots and inbound counting unit/exclusions. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-http-client.test.ts tests/services/a2a-member-transport.test.ts tests/services/event-names.test.ts tests/services/workflow-engine-factory.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/a2a-telemetry-ledger.test.ts tests/commands/agent/run-spec-flag.test.ts tests/commands/agent/run.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/trace.test.ts tests/commands/shared-options.test.ts tests/commands/task/run-link.test.ts tests/shared-option-parity.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts (PASS), cd packages/contracts && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability.test.ts (PASS) |
| R4 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-http-client.test.ts tests/services/a2a-member-transport.test.ts tests/services/event-names.test.ts tests/services/workflow-engine-factory.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-http-client.test.ts tests/services/a2a-member-transport.test.ts tests/services/event-names.test.ts tests/services/workflow-engine-factory.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/a2a-telemetry-ledger.test.ts tests/commands/agent/run-spec-flag.test.ts tests/commands/agent/run.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/trace.test.ts tests/commands/shared-options.test.ts tests/commands/task/run-link.test.ts tests/shared-option-parity.test.ts (PASS) |
| AC2 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/mcp-e2e.test.ts tests/modules/a2a/routes.test.ts tests/modules/observability/index.test.ts (PASS), cd packages/contracts && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability.test.ts (PASS) |
| AC4 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/operational-a2a.test.ts tests/analytics/operational-mcp.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-http-client.test.ts tests/services/a2a-member-transport.test.ts tests/services/event-names.test.ts tests/services/workflow-engine-factory.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/history/history-perf.test.tsx tests/modules/history/tool-using-mcp-link.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/mcp-tab.test.tsx tests/modules/observability/summary-a2a-card.test.tsx tests/modules/observability/summary-mcp-card.test.tsx tests/modules/observability/tabs.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Open findings are advisory only (P3/P4); no P1–P2 findings.

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 (minor) | `apps/server/src/modules/a2a/index.ts:640` | The POST `/a2a/members/:member/tasks/:target` wrapper labels every hit `cancel`, including a POST whose target lacks the `:cancel` suffix (404). | Classify a non-`:cancel` target as `other` so the operation dimension stays truthful. |
| P4 (advisory) | `packages/domain/src/analytics/operational-a2a.ts:105` | Retention label prose hard-codes the default 10,000-rows-per-prefix cap; a configured non-default quota is not reflected (same as the MCP aggregate). | Acceptable now; reflect the configured quota if it becomes per-project configurable. |
| P4 (advisory) | `docs/design/operational-execution-observability.md:3` | J95 design doc still reads `status: proposed` although two of three tasks now ship. | Flip to implemented when task 1668 validates the combined three-trend scene. |

Notes: AC2/AC3 wording is feature-level — this task delivers the A2A trend and A2A tab; the three-trend Summary scene completes in task 1668. Gate evidence is the light-tier (`DEFERRED`) receipt under the default `deferQualityGate` policy; browser/heavy checks remain the feature `test:heavy` suite's responsibility (ADR-119).

### References

- Feature: J95

### History

- 2026-12-22T00:12:24.639Z todo → wip (system)
- 2026-12-22T00:14:04.206Z wip → testing (system)
- 2026-12-22T00:14:05.204Z testing → done (system)

