---
schema_version: 1
name: Restore System Events tab order and split Summary operational trend lanes
status: backlog
template: standard
created_at: 2026-12-22T19:06:28.225Z
updated_at: "2026-12-22T20:29:25.693Z"

---

## 1681. Restore System Events tab order and split Summary operational trend lanes

### Background

The Observability tabs for MCP, A2A and Workflow were added with hints saying counts cover only retained `system_events` rows. A review found no trimmed MCP/A2A rows yet, but did find calls that were never recorded: Codex logged 12 failed MCP calls and the ledger held none, because the gateway refuses them before any project sees them. Startup and handshake failures reached no Board either. A2A counted undeclared addresses as requests, gave no failure reason, and ignored local inbox delivery, which is the designed local path (ADR-148). Two workflow runs stored `started_at` in seconds and appear in 1970.

### Requirements

- [ ] R1. Observability tab order is Summary, System Events, then MCP, A2A, Workflow and the remaining tabs unchanged.
- [ ] R2. Summary renders Workflow Volume Over Time in its own full-width lane, and MCP and A2A Volume Over Time share one lane at xl width; all stack on narrow screens.
- [ ] R3. `mcp.*` and `a2a.*` rows are never trimmed by default; an explicit per-prefix override still applies; other prefixes keep the 10,000 default.
- [ ] R4. A gateway call that fails before its resolved project answers writes one `mcp.tool.failed` row to that project's ledger with a stable `errorCode`; failures the project already recorded are not written twice; recording never changes the reply.
- [ ] R5. MCP failures tied to no project (unknown or missing project, rejected requests, stdio bridge failures) are logged durably and shown in the MCP tab as machine-wide counts, separate from project totals.
- [ ] R6. A2A requests record a structural failure reason; a member with no declared address records no request; the A2A tab shows the reason.
- [ ] R7. The A2A tab shows local inbox deliveries separately from A2A requests.
- [ ] R8. MCP, A2A and Workflow responses carry the first recorded time, and their coverage text states what is actually kept.
- [ ] R9. All six data tabs use one shared coverage icon with a tooltip in place of inline hints; it turns to a labelled partial-data state only when the range starts before the oldest kept row of a trimmed type.
- [ ] R10. Run timestamps stored in seconds are read as seconds, so no run appears in 1970.

### Acceptance Criteria

- [ ] AC1 (R1, R2). Given the Board, when Observability opens, then System Events is second and Summary shows Workflow alone above MCP and A2A side by side.
- [ ] AC2 (R3). Given more than 10,000 `mcp.*` rows, when another is written, then none is deleted; with an override of N, N remain.
- [ ] AC3 (R4). Given a project whose server cannot start, when an agent calls a tool through the gateway, then the caller gets the same error and that project's ledger gains exactly one failed row.
- [ ] AC4 (R5). Given a call naming an unknown project and a bridge that cannot reach the gateway, when the MCP tab loads, then both appear with reason, count and last time, and project totals are unchanged.
- [ ] AC5 (R6). Given a member with no address, when a card check runs, then no request row is written; given an HTTP 502, then the row reads `http_502`.
- [ ] AC6 (R7). Given inbox messages in range, when the A2A tab loads, then they are counted by status apart from request totals, even with zero requests.
- [ ] AC7 (R8, R9). Given each of the six tabs, when the icon is hovered, focused or clicked, then its coverage details appear.
- [ ] AC8 (R10). Given a run with `started_at` in seconds, when Workflow analytics run, then it falls on its real date.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- **Retention:** `quota: null` means unlimited and stays in the resolved list, so the catch-all cannot append a default. Chosen over hourly totals (loses p95 and detail) and a dedicated table (migration and double writes).
- **Gateway failures:** the gateway handler stays IO-free and hands resolved failures to an optional `onMcpCallFailed` dependency; the CLI composition writes the row. `upstream-refused` and `upstream-no-result` are skipped because the project recorded them.
- **Failures without a project:** they stay in the existing gateway JSONL log, which every Board can read, so no project's totals are inflated. The log rotates at 5 MiB with one older file.
- **A2A:** the address is resolved before a request is measured. Reasons are `credential`, `unreachable`, `http_<status>`, `invalid_response`, `cancelled`; free text is never stored.
- **Inbox:** read `inbox_messages`; no new event.
- **Coverage UI:** one component on the existing `PinnableTooltip`. Workflow events keep their limit (about 4-5 GB a year without it); the Workflow tab reads `runs`, so it is unaffected.

### Plan

- [ ] Unlimited quota marker and defaults
- [ ] Gateway failure recording, rejected requests, bridge failures, log reader
- [ ] A2A reasons, address resolution, inbox counts
- [ ] First-recorded fields, contracts, routes, seconds timestamps
- [ ] Shared coverage icon on all six tabs
- [ ] Docs, gate, browser check

### Solution

| Requirement | Main sites |
| --- | --- |
| R1, R2 | `apps/web/src/modules/observability/tabs.ts`, `SummaryTab.tsx` |
| R3 | `packages/app/src/services/system-event-retention.ts`, `packages/domain/src/dao/system-event-dao.ts`, `apps/cli/src/system-event-ledger.ts` |
| R4 | `packages/app/src/services/project-gateway.ts` (`onMcpCallFailed`), `apps/cli/src/system-event-ledger.ts` (`recordGatewayMcpFailure`), `apps/cli/src/commands/self/serve.ts` |
| R5 | `packages/app/src/services/gateway-event-log.ts` (`readUnattributedMcpFailures`), `apps/cli/src/commands/mcp.ts`, `McpTab.tsx` |
| R6 | `packages/app/src/services/a2a-member-transport.ts`, `A2aTab.tsx` |
| R7 | `packages/domain/src/dao/inbox-dao.ts` (`countByStatus`), `operational-a2a.ts`, `A2aTab.tsx` |
| R8, R10 | `packages/domain/src/analytics/operational-{mcp,a2a,workflow}.ts`, `packages/contracts/src/observability.ts` |
| R9 | `apps/web/src/modules/observability/CoverageInfo.tsx`, used by all six data tabs |

`SPUR_GATEWAY_EVENT_LOG` overrides the gateway log path. The test preload sets it, because test refusals were being written to the real log and counted on the Board.

### Testing

- 2026-12-22: lint, typecheck, pre and post rules pass; full suite 15,485 pass, 0 fail, per-file coverage thresholds met.
- Browser check at 1440 px on a copy of the live database: the coverage icon and tooltip open on all six tabs, no overflow.
- Known limits: high-volume types (workflow, agent, process, queue, scheduler, task) keep the 10,000-row limit; usage is counted per project; one successful `sp_task_create` (2026-12-01T22:25:14Z) is missing from the ledger with no known cause.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
