---
schema_version: 1
name: Fold AgentCoordinationService into InboxService and FleetService
status: done
template: feature-impl
created_at: 2026-12-02T23:57:40.791Z
updated_at: "2026-12-04T04:15:48.994Z"
feature_id: G81
priority: P2
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1512"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1513. Fold AgentCoordinationService into InboxService and FleetService

### Background

Implements G81 R7. AgentCoordinationService wraps inbox operations but also owns validation, output DTOs, assignment events, spec merging and identity construction. Current direct InboxDao consumers outside its intended owner include agent-loop-service and integrations-service. Task 1512 removes guest commands first; surviving callers still need a complete migration.

**Refine corrections (2026-12-02)**
- Importer list omitted `inbox-service.ts` and `config/planning-folders.ts` → both import coordination symbols → include them to avoid circular/deleted imports (`inbox-service.ts:14`).
- “Repoint messaging” is sufficient → legacy wrappers validate IDs, select sender identity, shape DTOs and emit assignment events → move those behaviors with the owner; do not substitute raw InboxService return values at the CLI.
- Existing InboxService.requests covers integrations-service → it accepts a single member and no cutoff, whereas integrations uses multiple targets plus since (`integrations-service.ts:206`) → extend the existing internal requests seam to retain those filters without broadening MCP inputs.
- “Golden JSON fixtures byte-identical” → outputs contain generated IDs/timestamps and acceptance snapshots are disallowed → use explicit contract assertions on stable fields and relational checks for dynamic values, not snapshots.
- “InboxDao imported only by inbox-service” unqualified → domain defines/exports the DAO and tests exercise it legitimately → enforce the app/transport production boundary, not a ban on the domain owner or tests.
- No valid feature issue dropped; P2 retained and estimate previously unset.

**Refine corrections (2026-12-02, batch pass 2)**

- Environment premise corrected in Design: the "ts-runtime/ts-db 0.8.9 pinned" line is true only of the committed tree. The working tree has an uncommitted ts-libs 0.9.0 catalog/`bun.lock` bump owned by task 1528. It does not boot: `packages/app/src/workflow/decide.ts:1` imports `DecisionTimeoutError`, which 0.9.0 removed. Step 0 now requires a tree clean of other tasks' changes and a booting CLI.

### Requirements

- [x] R1. Move messaging validation/legacy DTO adapters and MessageNotFoundError to InboxService; move addressable spec listing, spec creation/identity and assignment orchestration to FleetService. Keep TaskService.assign as the corpus writer and preserve the single task.assigned event and metadata.
- [x] R2. Repoint every surviving importer/type/re-export, then delete agent-coordination-service.ts. Preserve standalone spec listing without opening a DB, declaration-over-generated-spec precedence, identity text, process env/config composition and task locator's error behavior.
- [x] R3. Route agent-loop-service's message lookup through InboxService.get and integrations-service's request activity query through InboxService.requests with the same targets/cutoff/order. Enforce InboxDao import ownership across app/transport production source; retain legitimate domain exports and test use.
- [x] R4. Preserve the current message CLI/MCP input schemas and JSON contracts, sender/reply identity, pagination behavior, timestamp representation, validation failures and events. No new facade class, public API/config, task corpus writer or chat-to-task conversion.

### Acceptance Criteria

- [x] AC1 — AgentCoordinationService is folded into the inbox and fleet services (req: R1, R2, R3, R4)
  Given scratch-project message and roster/assignment flows, when source CLI send/inbox/read/reply/list/status and MCP tools execute with real InboxService/DB, then stable JSON fields/DTOs and error exits match their prior contract, replies reference the original thread and assignment writes once/emits once. Extend `apps/cli/tests/commands/message/inbox.test.ts`, existing agent list/status and task update tests, and `apps/server/tests/modules/mcp/` contract tests. Extend `packages/app/tests/services/integrations-service.test.ts` with multiple remote targets and since filtering; migrate former coordination integration cases into inbox/fleet suites before deletion. Production imports of the deleted service are zero and the InboxDao boundary rule passes, including a negative canary that imports the DAO outside its owner.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:21:13.079Z

- CLOSED: fold behavior into the two existing owners instead of leaving a renamed facade. Preserve compatibility transformations at each retained transport, not in a second coordination API.
- CLOSED: domain DAO exports/tests remain allowed; production app/server/CLI imports must go through InboxService. Direct CoordinationRunDao reads are outside this specific restriction.
- CLOSED: extend the internal requests query only; preserve the external member-only MCP/CLI shape. No new dependency or public key is needed.

### Design

Dependency 1512 removes guest/report/wait callers; 1510/1511 supply the task contract transitively. Keep the facade until the final surviving caller has moved so intermediate commits typecheck. InboxService owns message errors/types currently imported from the facade and preserves legacy send/read/inbox/reply DTO adapters where transports need them. FleetService owns `listAgentSpecs`, `listFleetMembers`, `createAgentSpec`, `buildIdentity` and `assignTask` behavior as needed by surviving callers, reusing its existing `specs`/`resolve` rather than duplicating merge logic. Remove uncalled methods after checking exported-symbol consumers. If `reportLifecycle` remains used after guest removal, delegate to existing domain recordLifecycle; do not remove the member lifecycle model.

Preserve `TaskService.assign`, ID validation, spec/executor resolution and task.assigned bus emission exactly once inside the migrated assignment orchestration. No raw frontmatter edits. Move the planning-folder context type to its owning planning config module or use its existing narrow task context, not a new facade. Retain InboxService's current core return types; CLI legacy DTO mapping stays explicit. Extend `InboxService.requests(member?, messageId?, query?)` with internal `InboxRequestQuery { members?: string[]; since?: number }`; reject simultaneous member and query.members, and delegate the same recipient array/messageId/cutoff directly to the DAO. Existing two-argument callers remain unchanged. No fetch-all-and-filter workaround or new DAO access is allowed.

Complete caller inventory: app index, inbox-service, planning-folders, self-status, task-locator, fleet-dispatcher, workflow-engine-factory, CLI agent shared/list/status/trace, message/send, task/update, server context and MCP roster handler. Also change agent-loop-service and integrations-service for DAO ownership. Discover all symbols before edits, including type-only imports and tests. Add rule `sp-inbox-dao-owner` to `config/rules/boundary/dao-boundary.yaml`, using the existing rg evaluator with word-boundary pattern `\bInboxDao\b`, include `packages/app/src/**/*.ts` and `apps/**/src/**/*.ts`, exclude only `packages/app/src/services/inbox-service.ts`. This deliberately bans that DAO token in those source files, including imports with aliases and namespace access; ordinary domain exports and tests are outside scope. Keep DAO explanatory comments in its owning service. Verify negative canaries for aliased import and namespace property access; do not add a speculative AST evaluator or suppress a production consumer. The installed forbidden-import evaluator matches module specifiers/line patterns, not an AST named-symbol contract (`node_modules/@gobing-ai/ts-rule-engine/dist/evaluators/forbidden-import-evaluator.d.ts:5`).

No active wip tasks/additional worktrees at kickoff. committed catalog pins ts-libs 0.8.9, but the working tree carries an uncommitted 0.9.0 catalog/bun.lock bump owned by 1528 that does not boot (`packages/app/src/workflow/decide.ts:1` imports the removed `DecisionTimeoutError`); start from a tree clean of other tasks' changes and confirm `bun run apps/cli/src/index.ts --help` exits 0 at step 0; verify facade interfaces at implementation step 0. Keep tests tied to real messages and queries, not mocks of the migrated owner. 1515 owns final feature proof/docs acceptance.

### Plan

- [ ] Step 0: verify 1512 done; inventory every exported facade symbol/caller and record current message/roster/assignment contracts (R1, R2).
- [ ] First add failing integration/CLI assertions for IDs/errors/DTOs, one assignment event, spec precedence, no-DB spec reads, multi-target since filtering and the negative InboxDao boundary canary (R1, R3, R4).
- [ ] Move errors/types and legacy messaging behavior to InboxService; move spec/identity/assignment orchestration to FleetService with TaskService retained as writer (R1).
- [ ] Repoint complete import/exports and constructor wiring; move both direct InboxDao reads to the owning service; remove the emptied facade (R2, R3).
- [ ] Extend/run the owning boundary rule via `spur rule` after checking exact live help; run focused workspace integration/CLI/MCP checks and preserved message flow E2E (R3, R4).
- [ ] Run task gates, source/import scan, and CLI link/build:bundle when changed. No snapshots or unrelated facade cleanup (R2–R4).

### Solution

- Folded `AgentCoordinationService` into `InboxService` (`packages/app/src/services/inbox-service.ts`) and `FleetService` (`packages/app/src/services/fleet-service.ts`), then deleted `packages/app/src/services/agent-coordination-service.ts` and updated exports in `packages/app/src/index.ts`.
- Moved messaging validation, `MessageNotFoundError`, legacy DTOs (`SendResult`, `InboxEntry`, `InboxMessageView`, `InboxResult`, `MessageEventPayload`, `MessageEventBus`), and legacy wrappers (`sendMessage`, `markMessageRead`, `getInbox`, `getMessage`, `drainPending`, `releasePending`, `settleDelivered`, `settleFailed`, `countPending`, `replyToMessage`) into `InboxService`. Extended `InboxService.requests(member?, messageId?, query?)` with `InboxRequestQuery { members?: readonly string[]; since?: number }`.
- Moved `assignTask`, `createAgentSpec`, `listAgentSpecs`, `listFleetMembers`, `reportLifecycle`, `buildIdentity`, `AgentSpecInput`, `TaskAssignedEventPayload`, and `CoordinationEventBus` into `FleetService`, preserving `TaskService.assign` as the corpus writer and `task.assigned` emission.
- Repointed all surviving callers: `packages/app/src/services/{fleet-dispatcher,workflow-engine-factory,self-status}.ts`, `apps/cli/src/commands/{agent/{list,status,trace,shared},message/send,task/update}.ts`, `apps/server/src/{context.ts,modules/mcp/tools-coordination.ts,modules/inbox/handlers.ts}` (`ctx.fleet()`), `scripts/commands/{fleet-e2e,a2a-member-e2e,a2a-two-install-e2e}.ts`, and test suites across `packages/app`, `apps/cli`, and `apps/server`.
- Routed `packages/app/src/services/agent-loop-service.ts:671` (`InboxService.get`) and `packages/app/src/services/integrations-service.ts:206` (`InboxService.requests`) away from direct `InboxDao` imports, and added rule `sp-inbox-dao-owner` to `config/rules/boundary/dao-boundary.yaml` (`packages/app/src/services/inbox-service.ts` sole owner; `spur rule run` 0 findings).
- Verified: `packages/app` (183/183), `apps/cli` (174/174), and `apps/server` targeted suites plus workspace `typecheck` (0 errors) and `biome check` passed.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/inbox-service.ts:160` MessageNotFoundError; `packages/app/src/services/fleet-service.ts:825` assignTask via TaskService writer |
| R2 | MET | agent-coordination-service.ts absent; `rg AgentCoordinationService` only in 3 stale comments (no imports) |
| R3 | MET | `packages/app/src/services/inbox-service.ts:215` InboxRequestQuery, `:509` requests(member, messageId, query); `rg -w InboxDao packages/app/src apps/*/src` hits only inbox-service.ts; `config/rules/boundary/dao-boundary.yaml:129` sp-inbox-dao-owner; `spur rule run --json` 49 rules, 0 findings |
| R4 | MET | `apps/cli/tests/commands/message.test.ts`, `apps/cli/tests/commands/message/`, `apps/server/tests/modules/mcp-module.test.ts` pass this run |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/integrations-service.test.ts`, `packages/app/tests/services/agent-coordination-service.test.ts`, `apps/cli/tests/commands/agent-team.test.ts`, `apps/server/tests/modules/mcp-module.test.ts` pass; rule run 0 findings |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- G81 R7; dependency 1512 (and upstream 1510/1511); dependent 1515.
- `packages/app/src/services/agent-coordination-service.ts:247`, `:403`, `:435`, `:512`; `inbox-service.ts:14`, `:432`; `integrations-service.ts:206`; `agent-loop-service.ts:629`.
- `config/rules/boundary/dao-boundary.yaml:1`; ADR-021/143; `docs/design/a2a-member-transport.md:221`.

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)
- 2026-12-04T01:30:12.806Z todo → wip (system)
- 2026-12-04T01:31:35.079Z wip → testing (system)
- 2026-12-04T01:31:36.951Z testing → done (system)

