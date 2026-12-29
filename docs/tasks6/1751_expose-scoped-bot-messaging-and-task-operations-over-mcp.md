---
schema_version: 1
name: Expose scoped bot messaging and task operations over MCP
status: todo
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-29T22:09:12.213Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1749", "1750"]
estimate_hours: 16
---

## 1751. Expose scoped bot messaging and task operations over MCP

### Background

SP-FLEET-004 · Feature G95 R6, R7. The existing claim tool is a compatibility anchor. Route both tool sets through the same authenticated services. See apps/server/src/modules/mcp/tools-pull-claim.ts:69 and docs/design/universal-agent-fleet.md:68.

**Refine corrections (2026-12-29)**

- A claim hint cannot be checked after claiming → InboxDao.claim at packages/domain/src/dao/inbox-dao.ts:360 selects queued rows before returning → constrain the atomic selection itself.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Share one authorized request across MCP and A2A. When they use bot_list, bot_agent_send, bot_inbox_list, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_get, A2A shows the same context and evidence, listing never claims work and identical replay returns one receipt.
- [ ] R2. Preserve compatibility and detect conflicting mutations. When the owner calls bot_task_fail and another caller reuses the mutation ID with different content, the original failure remains visible through legacy reads and the conflicting mutation is refused.

Scope boundary. Publish eight scoped tools here. Reserve bot_artifact_put and bot_artifact_get for 1753. No provider access to the full gateway or changes to legacy tool signatures.

### Acceptance Criteria

- [ ] AC1 — Share one authorized request across MCP and A2A (req: R1)
  Given a scoped operator and a worker bound to one member
  When they use bot_list, bot_agent_send, bot_inbox_list, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_get
  Then A2A shows the same context and evidence, listing never claims work and identical replay returns one receipt
  Verify in apps/server/tests/modules/mcp/managed-bot.test.ts (new gateway integration suite).

- [ ] AC2 — Preserve compatibility and detect conflicting mutations (req: R2)
  Given a claimed assignment and clients using existing sp_worker tools
  When the owner calls bot_task_fail and another caller reuses the mutation ID with different content
  Then the original failure remains visible through legacy reads and the conflicting mutation is refused
  Verify in apps/server/tests/modules/mcp/managed-bot.test.ts (new gateway integration suite).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:09:10.360Z

Closed for G95 under ADR-167. Publish eight scoped tools here. Reserve bot_artifact_put and bot_artifact_get for 1753. No provider access to the full gateway or changes to legacy tool signatures.

### Design

Pending premises. Before implementation recheck 1749 returns the same assignment and context on replay and 1750 enforces principal, project, destination and worker rights for every route.

In apps/server/src/modules/mcp/index.ts register a scoped built-in catalog and tools-bot.ts handlers with the verified principal passed by dispatchTool (line 569). Reserve bot against manifest collisions before discovery or direct invocation. Restrict the bot surface to authorized descriptors and calls. Preserve full legacy discovery for existing clients. Use docs/design/universal-agent-fleet.md §4 tool table for inputs and outputs. Paginate bot_list and bot_inbox_list after filtering. Route bot_agent_send and bot_task_get through A2aTaskService. Require read scope for discovery, write and send rights for sends, bound worker scope for claim/progress/settlement.

Thread optional taskId through WorkerPullService.claim and InboxService into the transaction. Return empty on a miss. Bind the opaque attempt handle to project, caller, member and run. bot_task_progress returns revision and cancellation without renewing the lease. Keep sp_worker_heartbeat on the trusted coordinator. Route bot_task_complete and bot_task_fail through shared settlement. Persist project-scoped mutationId or updateId, actor, operation, normalized payload digest and receipt atomically with the change. Reauthorize replay, return only identical receipts, refuse altered or foreign reuse without leaking results. Never log handles. Leave attempt recovery to 1752 and catalog extension to 1753.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1, R2 — Pending premises. Before implementation recheck 1749 returns the same assignment and context on replay and 1750 enforces principal, project, destination and worker rights for every route. Confirm locked dependencies and generated schemas are current.
- [ ] R1, R2 — Reproduce the missing behavior first in apps/server/tests/modules/mcp/managed-bot.test.ts (new gateway integration suite). Use real tools/list and tools/call, including call before list, collision, concurrent hinted claims, stale handles and cross-caller replay. Read success and failure through A2A and exercise sp_worker_* on the same ledger.
- [ ] R1, R2 — Bind bot_list, bot_agent_send, bot_inbox_list, bot_task_get, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_fail to existing services. Reject namespace collisions and require verified caller propagation. Preserve existing sp_worker tools. Follow the Design above.
- [ ] After integration, verify G95 R6, R7. Start the scoped MCP endpoint and a legacy A2A reader with one bound worker, then replay matching and conflicting requests.
- [ ] Compare returned IDs, visibility, terminal receipts and legacy client reads. Verify the remaining two artifact tools in the artifact task. Attach a sanitized transcript and actual observations to 1751.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

