---
schema_version: 1
name: Expose scoped bot messaging and task operations over MCP
status: todo
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-29T21:55:02.513Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1749", "1750"]
---

## 1751. Expose scoped bot messaging and task operations over MCP

### Background

SP-FLEET-004 · Feature G95 R6, R7. The existing claim tool is a compatibility anchor. Route both tool sets through the same authenticated services. See apps/server/src/modules/mcp/tools-pull-claim.ts:69 and docs/design/universal-agent-fleet.md:68.

### Requirements

- [ ] R1. Share one authorized request across MCP and A2A. When they use bot_list, bot_agent_send, bot_inbox_list, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_get, A2A shows the same context and evidence, listing never claims work and identical replay returns one receipt.
- [ ] R2. Preserve compatibility and detect conflicting mutations. When the owner calls bot_task_fail and another caller reuses the mutation ID with different content, the original failure remains visible through legacy reads and the conflicting mutation is refused.

### Acceptance Criteria

- [ ] AC1 — Share one authorized request across MCP and A2A
- [ ] AC2 — Preserve compatibility and detect conflicting mutations

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Bind bot_list, bot_agent_send, bot_inbox_list, bot_task_get, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_fail to existing services. Reject namespace collisions and require verified caller propagation. Preserve existing sp_worker tools. The main review risk is public protocol compatibility.

Integrated proof for R6, R7 on the assembled tree before certification. Start the scoped MCP endpoint and a legacy A2A reader with one bound worker, then replay matching and conflicting requests. Compare returned IDs, visibility, terminal receipts and legacy client reads. Verify the remaining two artifact tools in the artifact task.

### Plan

- [ ] Start from apps/server/src/modules/mcp/tools-pull-claim.ts:69. Add a failing fixture for public protocol compatibility and capture the baseline.
- [ ] Bind bot_list, bot_agent_send, bot_inbox_list, bot_task_get, bot_task_claim, bot_task_progress, bot_task_complete and bot_task_fail to existing services. Reject namespace collisions and require verified caller propagation. Preserve existing sp_worker tools.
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

