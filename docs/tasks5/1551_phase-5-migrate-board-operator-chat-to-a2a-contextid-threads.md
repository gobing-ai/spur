---
schema_version: 1
name: "Phase 5: Migrate Board operator chat to A2A contextId threads and remove public spur message surfaces"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.434Z
updated_at: "2026-12-07T02:03:26.251Z"
feature_id: G82
priority: P2
tags:
  - simplification
  - board
  - cli
  - mcp
  - phase-5
estimate_hours: 8

dependencies: ["1550"]
---

## 1551. Phase 5: Migrate Board operator chat to A2A contextId threads and remove public spur message surfaces

### Background

Feature G82 Phase 5 (ADR-160, ADR-051 operator-approved 2026-12-06). Once delegation workflows and runtime dispatch run exclusively on `A2aTaskService` and structured artifacts, the public `spur message` CLI (`apps/cli/src/commands/message/*`) and `sp_message_*` MCP tools (`apps/server/src/modules/mcp/tools-coordination.ts:20-89`) duplicate A2A Task and thread concepts. Migrating Board `GlobalAgentBar` and Projects chat to A2A `contextId` threads and retiring public `spur message` surfaces simplifies Spur while keeping `inbox_messages` strictly private behind `A2aTaskService`. Depends on `1550`. Covers feature scenario R10.

**Refine corrections (2026-12-06):**
- Audited all `apps/web` and `packages/contracts` callers of `inbox.*`: discovered `apps/web/src/modules/integrations/IntegrationsModule.tsx:43`, `A2aTab.tsx:32`, and `A2aSequence.tsx:29,55` depend on `inbox.timeline` and `inbox.requests` for read-only A2A observability. Design explicitly preserves/renames that read-only oRPC projection under `a2a.*` so the Integrations A2A tab never breaks when `inbox.*` chat endpoints and `spur message` CLI are retired.
- Pinned exact chat and MCP removal targets: `apps/web/src/components/GlobalAgentBar.tsx:455`, `apps/web/src/modules/projects/InboxView.tsx:71`, `apps/cli/src/commands/message/*`, `apps/server/src/modules/mcp/tools-coordination.ts:20-89`, and `packages/app/src/services/mcp-builtin-tools.ts`.

### Requirements

- [ ] R1. Expose A2A contextId thread send, list, and stream endpoints on oRPC and migrate Board GlobalAgentBar and Projects chat panes to them.
- [ ] R2. Remove public spur message CLI commands (apps/cli/src/commands/message/*: send, inbox, show, read, reply, watch) and unregister the message noun.
- [ ] R3. Remove sp_message_send, sp_message_inbox, and sp_message_reply from apps/server/src/modules/mcp and packages/app/src/services/mcp-builtin-tools.ts.
- [ ] R4. Keep inbox_messages table and InboxService strictly private to A2aTaskService, and update docs/04_DESIGN.md, design satellites, plugin references, and parity tests.

### Acceptance Criteria

- [ ] AC1 — Board operator chat migrates to A2A contextId threads and public spur message surfaces are removed (req: R1, R2, R3, R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Migrate all remaining UI/oRPC consumers off `inbox.*` onto A2A `contextId` thread + read-only A2A timeline procedures, then remove the public `spur message` CLI noun and `sp_message_*` MCP tools while keeping `inbox_messages` + `InboxService` strictly private behind `A2aTaskService`.

**Exact migration & removal surface (tree-verified 2026-12-06):**
- **oRPC & Server (`packages/contracts/src/a2a.ts`, `apps/server/src/modules/a2a/`, `apps/server/src/modules/inbox/handlers.ts`):**
  - Add typed A2A `contextId` thread endpoints (`a2a.threads.send`, `a2a.threads.list`, `a2a.threads.get`, plus read-only `a2a.timeline` / `a2a.requests` projection replacing `inbox.timeline` / `inbox.requests`).
  - Keep `inbox_messages` table and `InboxService` intact internally as `A2aTaskService`'s private queue/lease store (zero destructive DB migration).
- **Board UI (`apps/web/src/`):**
  - Migrate `apps/web/src/components/GlobalAgentBar.tsx:455` and `apps/web/src/modules/projects/InboxView.tsx:71` from `api.inbox.send` to `api.a2a.threads.send` (preserving project-fenced submission & SSE streaming).
  - Re-point `apps/web/src/modules/integrations/IntegrationsModule.tsx:43`, `A2aTab.tsx:32`, and `A2aSequence.tsx:29,55` from `inbox.timeline`/`inbox.requests` to `a2a.timeline`/`a2a.requests`.
- **CLI & MCP Removal (ADR-051 operator-approved):**
  - Delete `apps/cli/src/commands/message/*` (`index.ts`, `send.ts`, `inbox.ts`, `show.ts`, `read.ts`, `reply.ts`, `watch.ts`, `shared.ts`) and unregister `message` in `apps/cli/src/index.ts`.
  - Remove `sp_message_send`, `sp_message_inbox`, and `sp_message_reply` from `apps/server/src/modules/mcp/tools-coordination.ts:20-89` and `packages/app/src/services/mcp-builtin-tools.ts` (update builtin tool count and parity tests; `sp_agent_status` remains).
- **Docs & Plugin Parity:**
  - Update `docs/04_DESIGN.md`, `docs/design/cli-contracts.md`, `docs/design/embedded-mcp-server.md`, `docs/design/inter-agent-control-plane.md`, `plugins/sp/skills/spur-cli/references/mcp-tools.md`, and remove `plugins/sp/skills/spur-cli/references/message.md`.

**Invariants:** Board GlobalAgentBar and Integrations A2A tab retain full UX; `bun run plugin-smoke`, MCP builtin-tool parity tests, and `bun run spur-check` all pass.

**Premise audit (2026-12-06, at batch run 2026-12-06T18:00Z — drift corrected):**
- **`packages/contracts/src/a2a.ts` does not exist.** The contracts package has `inbox.ts` (with `inbox.timeline` / `inbox.requests`) and no A2A thread/`contextId` module, so this task CREATES the contract module plus its server handlers — it is not a re-point of an existing surface. Budget accordingly (contracts + `apps/server/src/modules/a2a/` + web migration + CLI/MCP removal).
- `apps/server/src/modules/a2a/` today holds only `index.ts` + `projection.ts`; there is no thread handler to extend.
- The rest of the cited surface exists and was spot-checked: `apps/web/src/components/GlobalAgentBar.tsx`, `modules/projects/InboxView.tsx`, `modules/integrations/{A2aTab,A2aSequence,IntegrationsModule}.tsx`, `apps/server/src/modules/mcp/tools-coordination.ts`, `packages/app/src/services/mcp-builtin-tools.ts`, `apps/server/src/modules/inbox/handlers.ts`.
- Note for the batch: `apps/cli/src/commands/message/{send,shared}.ts` were already narrowed by task 1544 (`send` no longer waits), so this task deletes them rather than re-migrating them.

#### Plan

### Plan

1. Add `a2a.threads.*` and read-only `a2a.timeline`/`a2a.requests` oRPC contracts and handlers in `packages/contracts` and `apps/server`.
2. Migrate `apps/web/src/components/GlobalAgentBar.tsx`, `apps/web/src/modules/projects/InboxView.tsx`, and `apps/web/src/modules/integrations/{IntegrationsModule,A2aTab,A2aSequence}.tsx` onto the `a2a.*` client procedures.
3. Delete `apps/cli/src/commands/message/*`, unregister `message` in `apps/cli/src/index.ts`, and remove `sp_message_send`/`sp_message_inbox`/`sp_message_reply` from `apps/server/src/modules/mcp/tools-coordination.ts` and `packages/app/src/services/mcp-builtin-tools.ts`.
4. Update design docs, `plugins/sp/skills/spur-cli/references/`, and parity/contract tests.
5. Run `bun run spur-check`, `bun run plugin-smoke`, and Board UI verification.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
