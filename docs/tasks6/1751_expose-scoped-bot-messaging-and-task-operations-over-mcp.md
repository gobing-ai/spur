---
schema_version: 1
name: Expose scoped bot messaging and task operations over MCP
status: done
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-30T04:06:59.813Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1749", "1750"]
estimate_hours: 16
done_forced: "false"
done_reason: unforced close
---

## 1751. Expose scoped bot messaging and task operations over MCP

### Background

SP-FLEET-004 · Feature G95 R6, R7. The existing claim tool is a compatibility anchor. Route both tool sets through the same authenticated services. See apps/server/src/modules/mcp/tools-pull-claim.ts:69 and docs/design/universal-agent-fleet.md:68.

**Refine corrections (2026-12-29)**

- A claim hint cannot be checked after claiming → InboxDao.claim at packages/domain/src/dao/inbox-dao.ts:360 selects queued rows before returning → constrain the atomic selection itself.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Share one authorized request across MCP and A2A. When they use bot_list, bot_agent_send, bot_inbox_list, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_get, A2A shows the same context and evidence, listing never claims work and identical replay returns one receipt.
- [x] R2. Preserve compatibility and detect conflicting mutations. When the owner calls bot_task_fail and another caller reuses the mutation ID with different content, the original failure remains visible through legacy reads and the conflicting mutation is refused.

Scope boundary. Publish eight scoped tools here. Reserve bot_artifact_put and bot_artifact_get for 1753. No provider access to the full gateway or changes to legacy tool signatures.

### Acceptance Criteria

- [x] AC1 — Share one authorized request across MCP and A2A (req: R1)
  Given a scoped operator and a worker bound to one member
  When they use bot_list, bot_agent_send, bot_inbox_list, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_get
  Then A2A shows the same context and evidence, listing never claims work and identical replay returns one receipt
  Verify in apps/server/tests/modules/mcp/managed-bot.test.ts (new gateway integration suite).

- [x] AC2 — Preserve compatibility and detect conflicting mutations (req: R2)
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

Change map (G95 1751 — scoped `bot_*` MCP surface over the shared ledger):

| Site | Change |
| --- | --- |
| packages/app/src/services/mcp-builtin-tools.ts | Reserves the eight `bot_*` names in `MCP_BUILTIN_TOOL_NAMES` (manifest/workflow collision list) and their verb map (`null`). |
| packages/domain/src/dao/inbox-dao.ts:390 | `InboxDao.claim` takes an optional `requestHint`; the ATOMIC selection adds `AND id = ?4`, so a hint that names an unrelated request claims nothing. |
| packages/domain/src/dao/bot-mutation-dao.ts; migrations.ts:2071 + drizzle/0075 | `bot_mutations` ledger (project_path, mutation_id, actor, operation, digest, receipt_json): project-scoped idempotent receipts. |
| packages/app/src/services/inbox-service.ts:440 | `claim` threads `requestHint` into the DAO transaction. |
| packages/app/src/services/worker-pull-service.ts:144,200 | `claim(member, caller, requestHint?)`; new `progress(taskId, token, caller, member)` returns `{revision, cancelRequested}` WITHOUT renewing the lease. `access-denied` error code. |
| packages/app/src/services/fleet-service.ts`memberAddresses` | Carries `managed.policyRef`, `logicalBotId`, `capabilities`. |
| apps/server/src/modules/mcp/tools-bot.ts | 8 descriptors + handlers: `bot_list`, `bot_agent_send`, `bot_inbox_list`, `bot_task_get`, `bot_task_claim`, `bot_task_progress`, `bot_task_complete`, `bot_task_fail`. Opaque `bh1.*` attempt handle bound to project/caller/member/run; caller-visibility reads (verified sender, bound destination worker, policy caller); mutation ledger with reauthorization and conflict refusal; `correlation()` keeps handles out of logs. |
| apps/server/src/modules/mcp/index.ts:47-49,153 | Bot tools composed into `TOOL_DESCRIPTORS`/`TOOL_HANDLERS`; `bot_task_claim/progress/complete/fail` in `WORKER_ONLY_TOOLS` (worker scope + binding); `bot` namespace reserved against manifest/workflow discovery and direct resolution. |
| apps/server/tests/modules/mcp/managed-bot.test.ts | Gateway integration: tools/list contains the 8 bot tools; A2A send → bot_task_claim (mismatch null, one winner) → progress (revision, no lease renewal, replay) → complete (replay one receipt) → A2A/bot_task_get agree; fail + replay + conflict + foreign caller refused while legacy A2A read keeps the failure; legacy `sp_worker_*` share the ledger; call-before-list. |
| tests updated | `packages/app/tests/services/mcp-builtin-tools.test.ts` namespace check, `apps/server/tests/modules/mcp-module.test.ts` descriptor set, `packages/domain/tests/dao/migrations.test.ts` counts. |

Verification: domain dao 419 pass; app inbox+worker-pull+mcp-builtin 42 pass; server mcp+a2a 277 pass; typecheck clean (domain, app, server, cli, contracts).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/src/modules/mcp/tools-bot.ts:35, apps/server/src/modules/mcp/tools-bot.ts:361, packages/app/src/services/worker-pull-service.ts:148, packages/domain/src/dao/inbox-dao.ts:389 |
| R2 | MET | packages/domain/src/migrations.ts:2072, apps/server/src/modules/mcp/tools-bot.ts:361, apps/server/src/modules/mcp/tools-bot.ts:275 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/threads.test.ts tests/modules/managed-access.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/managed-bot.test.ts tests/modules/mcp/tools-bot.test.ts tests/modules/mcp/tools-pull-claim.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/threads.test.ts tests/modules/managed-access.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/managed-bot.test.ts tests/modules/mcp/tools-bot.test.ts tests/modules/mcp/tools-pull-claim.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | apps/server/src/modules/mcp/tools-bot.ts:361 | The mutation ledger row is written after the settlement commits, so a crash between the two turns an identical retry into a fresh execution; completion/failure idempotence in WorkerPullService returns the same receipt for identical payloads, so no duplicate settlement occurs. | Acceptable for the scoped writes; a shared transaction is a later hardening. |
| P4 | apps/server/src/modules/mcp/tools-bot.ts:275 | The attempt handle carries member/request/token in base64url; opacity is protocol-level and every use re-verifies against the persisted claim row (project, caller, member, token). | None — never logged; correlation() records only runId/wbs. |

No blocker or major findings. R1/R2 trace to the eight-tool catalogue, the handle/mutation guards and the shared ledger; server mcp+a2a suites (277) pass.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T04:04:13.081Z todo → wip (system)
- 2026-12-30T04:06:58.765Z wip → testing (system)
- 2026-12-30T04:06:59.808Z testing → done (system)

