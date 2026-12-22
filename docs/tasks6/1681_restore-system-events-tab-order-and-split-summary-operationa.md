---
schema_version: 1
name: Restore System Events tab order and split Summary operational trend lanes
status: done
template: standard
created_at: 2026-12-22T19:06:28.225Z
updated_at: "2026-12-22T21:22:37.153Z"

priority: P1
estimate_hours: 1
done_forced: "false"
done_reason: unforced close
---

## 1681. Restore System Events tab order and split Summary operational trend lanes

### Background

The Observability tabs for MCP, A2A and Workflow were added with hints saying counts cover only retained `system_events` rows. A review found no trimmed MCP/A2A rows yet, but did find calls that were never recorded: Codex logged 12 failed MCP calls and the ledger held none, because the gateway refuses them before any project sees them. Startup and handshake failures reached no Board either. A2A counted undeclared addresses as requests, gave no failure reason, and ignored local inbox delivery, which is the designed local path (ADR-148). Two workflow runs stored `started_at` in seconds and appeared in 1970.

This describes the state before commit `e21c3f9e0d`, which implements R1-R10.

**Refine corrections (2026-12-22)**

- Plan read as unstarted → all six steps landed in `e21c3f9e0d` → steps ticked; what remains is verification, not implementation.
- Design listed `cancelled` as an A2A failure reason and omitted `timeout` → `cancelled` is an outcome and `timeout` is a reason (`packages/app/src/services/a2a-member-transport.ts`) → Design corrected.
- Design said `http_<status>` is recorded as a reason → readers derive it from the status code when no reason was recorded → Design and AC5 corrected.
- AC lines used a form without requirement links → rewritten as `AC<n> — title (req: R<n>)`, each naming the test that observes it.
- Testing omitted the feature-wide gate → `bun run spur-check-feature` exited 1 on one timeout → recorded in Testing.

### Requirements

- [x] R1. Observability tab order is Summary, System Events, then MCP, A2A, Workflow and the remaining tabs unchanged.
- [x] R2. Summary renders Workflow Volume Over Time in its own full-width lane, and MCP and A2A Volume Over Time share one lane at xl width; all stack on narrow screens.
- [x] R3. `mcp.*` and `a2a.*` rows are never trimmed by default; an explicit per-prefix override still applies; other prefixes keep the 10,000 default.
- [x] R4. A gateway call that fails before its resolved project answers writes one `mcp.tool.failed` row to that project's ledger with a stable `errorCode`; failures the project already recorded are not written twice; recording never changes the reply.
- [x] R5. MCP failures tied to no project (unknown or missing project, rejected requests, stdio bridge failures) are logged durably and shown in the MCP tab as machine-wide counts, separate from project totals.
- [x] R6. A2A requests record a structural failure reason; a member with no declared address records no request; the A2A tab shows the reason.
- [x] R7. The A2A tab shows local inbox deliveries separately from A2A requests.
- [x] R8. MCP, A2A and Workflow responses carry the first recorded time, and their coverage text states what is actually kept.
- [x] R9. All six data tabs use one shared coverage icon with a tooltip in place of inline hints; it turns to a labelled partial-data state only when the range starts before the oldest kept row of a trimmed type.
- [x] R10. Run timestamps stored in seconds are read as seconds, so no run appears in 1970.

### Acceptance Criteria

- [x] AC1 — System Events is the second tab (req: R1)
  - Given the Board, when Observability opens, then the order is Summary, System Events, MCP, A2A, Workflow, then the rest. Observed by `apps/web/tests/modules/observability/tabs.test.ts`.
- [x] AC2 — Workflow volume has its own lane (req: R2)
  - Given an xl viewport, when Summary renders, then Workflow fills one lane and MCP and A2A share the next; all stack on narrow screens. Observed by `apps/web/tests/modules/observability/summary-three-trends.test.tsx` (lane classes) and a browser check at both widths.
- [x] AC3 — MCP and A2A rows are never trimmed by default (req: R3)
  - Given default retention, then `mcp` and `a2a` are unlimited and other prefixes keep 10,000; given an override of N, then N applies. Observed by `packages/app/tests/services/system-event-retention.test.ts`.
- [x] AC4 — A gateway failure is recorded once in its project (req: R4)
  - Given a project whose server cannot answer, when an agent calls a tool through the gateway, then the caller gets the same error and that project's ledger gains exactly one failed row. Observed by `apps/cli/tests/gateway-mcp-ledger.test.ts` and `packages/app/tests/services/project-gateway-mcp.test.ts`.
- [x] AC5 — Failures without a project are shown separately (req: R5)
  - Given an unknown project name or an unreachable gateway, when the MCP tab loads, then reason, count and last time appear and project totals are unchanged. Observed by `packages/app/tests/services/gateway-event-log.test.ts` and `apps/server/tests/modules/observability/index.test.ts`.
- [x] AC6 — A2A failures carry a reason (req: R6)
  - Given a member with no address, then no request row is written; given an HTTP 502 with no recorded reason, then the summary reads `http_502`. Observed by `packages/app/tests/services/a2a-http-client.test.ts` and `packages/domain/tests/analytics/operational-a2a.test.ts`.
- [x] AC7 — Inbox deliveries are counted apart from requests (req: R7)
  - Given inbox messages in range, then they are counted by status even with zero requests. Observed by `packages/domain/tests/analytics/operational-a2a.test.ts`.
- [x] AC8 — Responses carry the first recorded time (req: R8)
  - Given recorded rows, then `recordedSince` is the first one whatever the window. Observed by `packages/domain/tests/analytics/operational-a2a.test.ts`; MCP and Workflow by API check.
- [x] AC9 — One coverage icon serves all six data tabs (req: R9)
  - Given any of the six tabs, when the icon is hovered, focused or clicked, then details open; partial data is labelled only when the range starts before the oldest kept row of a trimmed type. Observed by `apps/web/tests/modules/observability/coverage-info.test.tsx` and a browser check.
- [x] AC10 — Start times stored in seconds show their real date (req: R10)
  - Given a run with `started_at` in seconds, then analytics place it on its real date. Observed by `packages/domain/tests/analytics/operational-workflow.test.ts`.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-22T20:49:37.927Z

- **Remove every row limit?** Closed: only `mcp` and `a2a`. Workflow events alone would add an estimated 4-5 GB a year, and the Workflow tab reads `runs`.
- **Coverage hints on the new tabs or all six?** Closed by Robin: all six share one component.
- **Combine usage across projects?** Closed: out of scope; each Board reports its own project.

### Design

- **Retention:** `quota: null` means unlimited and stays in the resolved list, so the catch-all cannot append a default. Chosen over hourly totals (loses p95 and detail) and a dedicated table (migration and double writes).
- **Gateway failures:** the gateway handler stays IO-free and hands resolved failures to an optional `onMcpCallFailed` dependency; the CLI composition writes the row. `upstream-refused` and `upstream-no-result` are skipped because the project recorded them.
- **Failures without a project:** they stay in the existing gateway JSONL log, which every Board can read, so no project's totals are inflated. The log rotates at 5 MiB with one older file.
- **A2A:** the address is resolved before a request is measured. Recorded reasons are `credential`, `unreachable`, `timeout` and `invalid_response`; readers derive `http_<status>` when none was recorded. `cancelled` is an outcome, not a reason. Free text is never stored.
- **Inbox:** read `inbox_messages`; no new event.
- **Coverage UI:** one component on the existing `PinnableTooltip`. Workflow events keep their limit; the Workflow tab reads `runs`, so it is unaffected.

### Plan

- [x] Unlimited quota marker and defaults
- [x] Gateway failure recording, rejected requests, bridge failures, log reader
- [x] A2A reasons, address resolution, inbox counts
- [x] First-recorded fields, contracts, routes, seconds timestamps
- [x] Shared coverage icon on all six tabs
- [x] Docs, task gate, browser check
- [x] Rerun `bun run spur-check-feature` to a clean pass
- [x] Verify AC1-AC10 against `e21c3f9e0d` plus the fixes from this verification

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

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/web/src/modules/observability/tabs.ts:72, apps/web/src/modules/observability/tabs.ts:73 |
| R2 | MET | apps/web/src/modules/observability/SummaryTab.tsx:651, apps/web/src/modules/observability/SummaryTab.tsx:654 |
| R3 | MET | packages/app/src/services/system-event-retention.ts:18, packages/app/src/services/system-event-retention.ts:50 |
| R4 | MET | apps/cli/src/system-event-ledger.ts:151, packages/app/src/services/project-gateway.ts:58 |
| R5 | MET | packages/app/src/services/gateway-event-log.ts:95, apps/web/src/modules/observability/McpTab.tsx:321 |
| R6 | MET | packages/domain/src/analytics/operational-a2a.ts:224, packages/app/src/services/a2a-member-transport.ts:489 |
| R7 | MET | apps/web/src/modules/observability/A2aTab.tsx:344, packages/domain/src/dao/inbox-dao.ts:769 |
| R8 | MET | packages/domain/src/analytics/operational-mcp.ts:57, packages/domain/src/analytics/operational-a2a.ts:107, packages/domain/src/analytics/operational-workflow.ts:106 |
| R9 | MET | apps/web/src/modules/observability/SystemEventsTab.tsx:1045, apps/web/src/modules/observability/McpTab.tsx:132, apps/web/src/modules/observability/A2aTab.tsx:193, apps/web/src/modules/observability/WorkflowTab.tsx:148, apps/web/src/modules/observability/JobsTab.tsx:606, apps/web/src/modules/observability/DecisionsTab.tsx:240 |
| R10 | MET | packages/domain/src/analytics/operational-workflow.ts:147 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | spur self exec check (PASS) |
| AC2 | MET | command | spur self exec check (PASS) |
| AC3 | MET | command | spur self exec check (PASS) |
| AC4 | MET | command | spur self exec check (PASS) |
| AC5 | MET | command | spur self exec check (PASS) |
| AC6 | MET | command | spur self exec check (PASS) |
| AC7 | MET | command | spur self exec check (PASS) |
| AC8 | MET | command | spur self exec check (PASS) |
| AC9 | MET | command | spur self exec check (PASS) |
| AC10 | MET | command | spur self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Resolution |
| --- | --- | --- | --- |
| minor | `apps/web/src/modules/observability/McpTab.tsx`, `A2aTab.tsx` | An explicit row limit on `mcp` or `a2a` removed rows without the partial-data label (R9). | Fixed; both tabs check retention for their own prefix. The new tests failed before the fix. |
| minor | `packages/app/tests/workflow/improvement-code-peak-rss-e2e.heavy.test.ts` | The noisy-measurement test relied on real memory readings differing, and failed the repo-wide gate once. | Fixed; the fixture now varies its memory use on purpose. |

`bun run spur-check-feature` on this tree: exit 0 (15,487 tests, then 65, 83 and 103 heavy tests; 0 failures).

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `apps/web/src/modules/observability/tabs.ts:72`, `apps/web/src/modules/observability/tabs.ts:73` |
| R2 | MET | `apps/web/src/modules/observability/SummaryTab.tsx:651`, `apps/web/src/modules/observability/SummaryTab.tsx:654` |
| R3 | MET | `packages/app/src/services/system-event-retention.ts:18`, `packages/app/src/services/system-event-retention.ts:50` |
| R4 | MET | `apps/cli/src/system-event-ledger.ts:151`, `packages/app/src/services/project-gateway.ts:58` |
| R5 | MET | `packages/app/src/services/gateway-event-log.ts:95`, `apps/web/src/modules/observability/McpTab.tsx:321` |
| R6 | MET | `packages/domain/src/analytics/operational-a2a.ts:224`, `packages/app/src/services/a2a-member-transport.ts:489` |
| R7 | MET | `apps/web/src/modules/observability/A2aTab.tsx:344`, `packages/domain/src/dao/inbox-dao.ts:769` |
| R8 | MET | `packages/domain/src/analytics/operational-mcp.ts:57`, `packages/domain/src/analytics/operational-a2a.ts:107`, `packages/domain/src/analytics/operational-workflow.ts:106` |
| R9 | MET | `apps/web/src/modules/observability/SystemEventsTab.tsx:1045`, `apps/web/src/modules/observability/McpTab.tsx:132`, `apps/web/src/modules/observability/A2aTab.tsx:193`, `apps/web/src/modules/observability/WorkflowTab.tsx:148`, `apps/web/src/modules/observability/JobsTab.tsx:606`, `apps/web/src/modules/observability/DecisionsTab.tsx:240` |
| R10 | MET | `packages/domain/src/analytics/operational-workflow.ts:147` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | `gate:test` (full suite): tabs.test.ts |
| AC2 | MET | command | `gate:test` (full suite): summary-three-trends.test.tsx; earlier headless check at 1600 px and 900 px |
| AC3 | MET | command | `gate:test` (full suite): system-event-retention.test.ts |
| AC4 | MET | command | `gate:test` (full suite): gateway-mcp-ledger.test.ts, project-gateway-mcp.test.ts |
| AC5 | MET | command | `gate:test` (full suite): gateway-event-log.test.ts, server observability/index.test.ts |
| AC6 | MET | command | `gate:test` (full suite): a2a-http-client.test.ts, operational-a2a.test.ts |
| AC7 | MET | command | `gate:test` (full suite): operational-a2a.test.ts |
| AC8 | MET | command | `gate:test` (full suite): operational-a2a.test.ts; MCP and Workflow values read from the live API |
| AC9 | MET | command | `gate:test` (full suite): coverage-info, mcp-tab and a2a-tab tests; the icon on all six tabs was browser-checked before the partial-data fix, whose state is covered by tests only |
| AC10 | MET | command | `gate:test` (full suite): operational-workflow.test.ts |

Verdict: PASS

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T20:49:49.828Z backlog → todo (system)
- 2026-12-22T20:55:54.881Z todo → wip (system)
- 2026-12-22T21:22:09.801Z wip → testing (system)
- 2026-12-22T21:22:11.332Z testing → done (system)

