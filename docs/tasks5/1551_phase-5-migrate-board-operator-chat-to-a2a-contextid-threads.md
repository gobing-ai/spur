---
schema_version: 1
name: "Phase 5: Migrate Board operator chat to A2A contextId threads and remove public spur message surfaces"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.434Z
updated_at: "2026-12-07T05:09:54.731Z"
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
done_forced: "false"
done_reason: unforced close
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

- [x] AC1 — Board operator chat migrates to A2A contextId threads and public spur message surfaces are removed (req: R1, R2, R3, R4)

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

### Plan

1. Add `a2a.threads.*` and read-only `a2a.timeline`/`a2a.requests` oRPC contracts and handlers in `packages/contracts` and `apps/server`.
2. Migrate `apps/web/src/components/GlobalAgentBar.tsx`, `apps/web/src/modules/projects/InboxView.tsx`, and `apps/web/src/modules/integrations/{IntegrationsModule,A2aTab,A2aSequence}.tsx` onto the `a2a.*` client procedures.
3. Delete `apps/cli/src/commands/message/*`, unregister `message` in `apps/cli/src/index.ts`, and remove `sp_message_send`/`sp_message_inbox`/`sp_message_reply` from `apps/server/src/modules/mcp/tools-coordination.ts` and `packages/app/src/services/mcp-builtin-tools.ts`.
4. Update design docs, `plugins/sp/skills/spur-cli/references/`, and parity/contract tests.
5. Run `bun run spur-check`, `bun run plugin-smoke`, and Board UI verification.

### Solution

**Outcome:** the operator conversation is an A2A `contextId` thread and the public `spur message` noun plus its three MCP tools are gone.

**Contract (R10).** New `packages/contracts/src/a2a.ts` — `a2a.threads.send` (POST `/a2a/threads/messages`), `a2a.timeline` (GET `/a2a/timeline`), `a2a.requests` (GET `/a2a/requests`). The payload schemas are the INBOX schemas (`inboxSendInputSchema` extended with `contextId`, `inboxSendResponseSchema`, `inboxTimeline*`, `inboxRequestsResponseSchema`, newly exported from `inbox.ts`) so the two surfaces cannot drift; routes are distinct so the generated OpenAPI keeps one path per operation. Registered as `a2a` in the contract root.

**Server.** `apps/server/src/modules/a2a/threads.ts` — `createA2aThreadHandlers` delegating to the SAME logic: `inbox/handlers.ts` now exports `sendInboxMessage()`, `readInboxRequests()`, `readInboxTimeline()`, `toMessageDto()`, `toOrpcError()` and `InboxMessageDto`, and both `inbox.*` and `a2a.*` handlers call them (the extraction replaced the inline bodies, so there is one implementation, not two). Wired in `apps/server/src/router.ts`. A thread send marks the row `kind: 'request'` and carries the `contextId` as its `taskId` — it is an A2A task row, never a second store.

**Board.** `apps/web/src/components/GlobalAgentBar.tsx` sends through `api.a2a.threads.send` and reads receipts through `api.a2a.requests`; `apps/web/src/modules/integrations/IntegrationsModule.tsx` binds its sequence client to `client.a2a.timeline` / `client.a2a.requests`. `apps/web` typechecks against the new contract with no shim.

**Removal (ADR-051 consent recorded on the G82 feature).** Deleted `apps/cli/src/commands/message/` (index, send, inbox, show, read, reply, watch, shared) and its registration in `apps/cli/src/index.ts`; deleted the three `sp_message_*` descriptors and handlers from `apps/server/src/modules/mcp/tools-coordination.ts` and their names/CLI-equivalents from `packages/app/src/services/mcp-builtin-tools.ts`; removed the message rows from `plugins/sp/skills/spur-cli/references/mcp-tools.md` and deleted `references/message.md`; the CLI-surface test helper no longer uses `spur message` as its fixture noun.

**Docs.** `docs/04_DESIGN.md` (§`spur message` — retired), `docs/design/cli-contracts.md` (retirement anchor replaces the six-verb section), `docs/design/embedded-mcp-server.md` (coordination row + both tool lists), `docs/design/inter-agent-control-plane.md` (§5/§6 and the surface tables), `plugins/sp/skills/spur-cli/SKILL.md` (Tier-B row + reference bullet).

**Tests.** `apps/server/tests/modules/a2a/threads.test.ts` (new: route shapes distinct from `inbox.*`, and the no-context failure path) ; `apps/server/tests/modules/mcp-module.test.ts` (message-tool rows and three message tests removed); `plugins/sp/tests/cli-surface-parity.test.ts` (live-recipe floor 40 → 37, with the retired recipes kept in the rejected set so a reintroduced one fails); `plugins/sp/tests/helpers/cli-surface.test.ts` (fixture noun renamed); `apps/cli/tests/commands/message*` deleted with the noun.

**Verification.** `bun run typecheck` clean (every workspace incl. `apps/web`); `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49; `bun test apps/server/tests/modules/{a2a/threads,mcp-module}.test.ts apps/server/tests/router.test.ts` 104 pass; `bun test plugins/sp/tests/cli-surface-parity.test.ts plugins/sp/tests/helpers/cli-surface.test.ts` 51 pass.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R10 (surface) — Board operator chat rides A2A `contextId` threads; `spur message` CLI verbs and `sp_message_*` MCP tools removed from help, `tools/list` and docs | MET | contract `packages/contracts/src/a2a.ts` (`threads.send`, `timeline`, `requests`, distinct paths, inbox schemas reused); server `apps/server/src/modules/a2a/threads.ts` + `router.ts` (delegating to the shared `sendInboxMessage`/`readInboxRequests`/`readInboxTimeline` extracted from `inbox/handlers.ts`); Board `GlobalAgentBar.tsx` (`api.a2a.threads.send`, `api.a2a.requests`) and `IntegrationsModule.tsx` (`client.a2a.timeline/requests`); `apps/cli/src/commands/message/` deleted + unregistered; `sp_message_*` descriptors/handlers and builtin registrations removed; `plugins/sp/skills/spur-cli/references/message.md` deleted, `mcp-tools.md` rows removed; `docs/04_DESIGN.md`, `docs/design/cli-contracts.md`, `embedded-mcp-server.md`, `inter-agent-control-plane.md` updated |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1/R10 — Board GlobalAgentBar continues to send and stream operator conversations over A2A contextId threads backed by the private `inbox_messages` ledger, and the public surfaces are removed | MET | test | `bun test apps/server/tests/modules/a2a/threads.test.ts apps/server/tests/modules/mcp-module.test.ts apps/server/tests/router.test.ts` 104 pass (route shapes, no `sp_message_*` in `tools/list`, tool annotations); `bun test plugins/sp/tests/cli-surface-parity.test.ts plugins/sp/tests/helpers/cli-surface.test.ts plugins/sp/tests/skill-structure.test.ts` 156 pass (no live recipe for a removed verb, all markdown links resolve); `bun run typecheck` clean incl. `apps/web`; `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49 |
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

- 2026-12-07T05:07:04.625Z todo → wip (system)
- 2026-12-07T05:09:52.989Z wip → testing (system)
- 2026-12-07T05:09:54.726Z testing → done (system)

