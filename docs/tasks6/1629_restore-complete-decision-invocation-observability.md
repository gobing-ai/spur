---
schema_version: 1
name: Restore complete decision invocation observability
status: done
template: issue
created_at: 2026-12-19T07:11:41.884Z
updated_at: "2026-12-19T07:26:09.957Z"

done_forced: "false"
done_reason: unforced close
---

## 1629. Restore complete decision invocation observability

### Background

Captured from the creation title: "Restore complete decision invocation observability".

### Requirements

- [x] R1. Decisions defaults to all retained invocations while explicit time filters remain accurate.
- [x] R2. MCP decision invocations emit lifecycle events and persist one redacted log row per invocation, without changing the served outcome on ledger failure.
- [x] R3. All recorded caller types are supported by the Board filter and response contract.
- [x] R4. Enabled executor failure rescues use the shared decision service in both CLI and server-native dispatch, and persist correlated events even without a caller-provided bus.

### Acceptance Criteria

- [x] AC1. Given retained decisions older than four hours, when Decisions opens without an explicit time range, the Board count equals the all-history API count and selecting four hours narrows it.
- [x] AC2. Given a decision invoked through MCP, the lifecycle and decision log share its invocation ID; a log DB failure preserves the underlying decision error.
- [x] AC3. Given MCP and executor decision log rows, the observability API filters both caller types and returns responses that satisfy the decision log contract.
- [x] AC4. Given enabled executor failure decisions, a CLI rescue without a run bus writes a matching terminal event and decision log row, and the server-native agent service invokes the same catalog decision.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Reproduce live window mismatch.
Add regression checks for default range and MCP lifecycle persistence.
Wire MCP telemetry and caller filtering.
Verify targeted tests and build.

### Root Cause

- `ObservabilityShell.tsx:29` initialized every tab to the shared four-hour window. The live decision endpoint reported 397 retained rows but zero in the requested four hours.
- `apps/server/src/modules/mcp/tools-decision.ts:117` previously called DecisionService without its bus/context/log options, so MCP calls served outcomes without ledger or log records.
- `apps/server/src/modules/observability/index.ts:259` and `packages/contracts/src/observability.ts:319` omitted executor caller attribution; both the API and Board filters were incomplete.
- Live `spur decision status --probe --json` confirmed kev-local served 'ok' in 248 ms and all three workflow decision switches are enabled.

- The retained ledger had 385 terminal-event samples and 388 completed log rows (397 total minus 9 rejected). Paging the live logs showed the three missing events all belonged to executor-failure-class. The CLI rescue passed no bus when its caller supplied none; server-native AgentService also omitted the configured rescue hook completely. Both failures now have red/green reproductions.

### Solution

- `apps/web/src/modules/observability/ObservabilityShell.tsx:29` selects the full retention window for Decisions unless a user chose an explicit range.
- `apps/server/src/modules/mcp/tools-decision.ts:102` wires the application decision service to the server event bus and project's redacted, configuration-aware DAO sink. Failed sink initialization is logged without changing the decision result.
- `packages/app/src/decision/decision-events.ts:37`, `packages/contracts/src/observability.ts:319`, `apps/server/src/modules/observability/index.ts:259`, and `apps/web/src/modules/observability/DecisionsTab.tsx:58` recognize MCP and executor caller attribution.
- `apps/server/tests/modules/mcp-module.test.ts:1574` exercises invocation logging and filtered API reads via an isolated database. `apps/web/tests/modules/observability/decisions-url-seed.test.ts:22` exercises the default range.

- `packages/app/src/decision/executor-rescue.ts:24` owns the former CLI rescue logic, reuses the caller's ledger-attached bus or creates a local tap and flushes it before returning. Both `apps/cli/src/context.ts:189` and `apps/server/src/context.ts:864` configure the same hook, with their project DB, schema map, and event bus.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Browser receipt .spur/run/1629-board-browser-receipt.json: 397 retained, 0 in four hours, 397 after selecting All; 93 web observability tests pass. |
| R2 | MET | (cd apps/server && bun test tests/context.test.ts tests/modules/mcp-module.test.ts tests/modules/observability/index.test.ts) — 192 pass, 0 fail. Real migrated database and shared invocation ID; failed database initialization preserves decision error. |
| R3 | MET | Same 192-test server run verifies MCP and executor caller filters, counts, and the Zod response contract. |
| R4 | MET | (cd packages/app && bun test tests/decision/executor-rescue.test.ts) — 9 pass, 0 fail; (cd apps/cli && bun test tests/context.test.ts tests/commands/decision.test.ts) — 46 pass, 0 fail; server 192-test run includes native rescue wiring. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | .spur/run/1629-board-browser-receipt.json — actual localhost Board URL, HeadlessChrome, verified both time-window transitions and zero failed HTTP requests. |
| AC2 | MET | test | apps/server/tests/modules/mcp-module.test.ts:1574 and :1631 — migrated in-memory DB, rejection event ID matches ledger row, sink failure preserves decision error. |
| AC3 | MET | test | apps/server/tests/modules/mcp-module.test.ts:1574 — response schema validation and one filtered row each for mcp and executor. |
| AC4 | MET | test | packages/app/tests/decision/executor-rescue.test.ts:94 and apps/server/tests/context.test.ts:579 — exact original missing terminal event and absent server hook reproduce before code and pass after. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-19T07:18:35.650Z todo → wip (system)
- 2026-12-19T07:19:13.838Z wip → testing (system)
- 2026-12-19T07:26:09.874Z testing → done (system)

