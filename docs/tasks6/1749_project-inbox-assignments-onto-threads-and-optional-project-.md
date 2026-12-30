---
schema_version: 1
name: Project inbox assignments onto threads and optional project work
status: done
template: standard
created_at: 2026-12-29T20:18:16.259Z
updated_at: "2026-12-30T02:13:52.113Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1748"]
estimate_hours: 10
done_forced: "false"
done_reason: unforced close
---

## 1749. Project inbox assignments onto threads and optional project work

### Background

SP-FLEET-002 · Feature G95 R3. A completed agent turn does not establish corpus completion. Keep verification evidence independent. See packages/app/src/services/a2a-task-service.ts:1189 and docs/design/universal-agent-fleet.md:52.

**Refine corrections (2026-12-29)**

- A task link is ambiguous → A2aTaskService.send at line 297 treats message.taskId as continuation → give parent and WBS links separate fields.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Keep operational work distinct from project completion. When all three turns return evidence and the operator opens their context, one thread shows the notification without a fourth assignment and the WBS still requires its original verification.

Scope boundary. Keep corpus promotion, automatic verification and new queues out of this projection.

### Acceptance Criteria

- [x] AC1 — Keep operational work distinct from project completion (req: R1)
  Given three requests linked to one WBS and one standalone notification
  When all three turns return evidence and the operator opens their context
  Then one thread shows the notification without a fourth assignment and the WBS still requires its original verification
  Verify in apps/server/tests/modules/a2a/threads.test.ts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:08:40.222Z

Closed for G95 under ADR-167. Keep corpus promotion, automatic verification and new queues out of this projection.

### Design

Pending premises. Before implementation recheck 1748 preserves the resolved instanceId after a roster reload.

In packages/app/src/services/a2a-task-service.ts project a managed request as one assignment keyed by inbox message ID. Persist verified requester, resolved instanceId, contextId (fallback threadId then message ID), optional parentAssignmentId and project-qualified wbs alongside acceptance. Validate parent visibility, same project and context, reject missing or cyclic parents and invalid WBS links. Keep parentRunId for runs. Resolve attempts by request ID. Test existing InboxDao storage across reopen before adding missing fields in packages/domain with an additive migration and upgrade fixture.

Use request intent for work. Record notifications, questions and answers as correlated conversation events without new executable requests. Preserve existing continueInput for authorized replies. Enforce unique managed message IDs per project, compare verified actor and normalized payload on replay, reject conflicting reuse and return the original selection on a match. Preserve legacy request keys. Expose the same projection for 1750 policy, 1751 tools and 1752 attempts.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1 — Pending premises. Before implementation recheck 1748 preserves the resolved instanceId after a roster reload. Confirm locked dependencies and generated schemas are current.
- [ ] R1 — Reproduce the missing behavior first in apps/server/tests/modules/a2a/threads.test.ts. Reopen the database after concurrent replay. Check request and run counts, notification in context, invalid links and an unlinked request. Compare WBS status, receipts and verification before and after.
- [ ] R1 — Reuse the accepted A2A message ID and coordination run. Store optional parent and project references separately from WBS completion. Follow the Design above.
- [ ] After integration, verify G95 R3. Send three requests and a notification through the project A2A endpoint, then reload the thread.
- [ ] Compare assignment counts, context IDs and the unchanged parent verdict before and after reload. Attach a sanitized transcript and actual observations to 1749.

### Solution

Change map (G95 1749 — inbox assignments onto threads and optional project work):

| Site | Change |
| --- | --- |
| packages/domain/src/dao/inbox-dao.ts:6,49-57,101-104 | `InboxMessageKind` gains `notification`/`question`/`answer` (conversation events, never executable); `InboxMessage`/`NewInboxMessage` gain `parentAssignmentId` and `wbs`; insert/select column plumbing and kind mapping. |
| packages/domain/src/migrations.ts:2058,2065; drizzle/0073,0074 | Additive columns `inbox_messages.parent_assignment_id`, `inbox_messages.wbs` behind `addColumnIfMissing` guards, mirrored SQL files. |
| packages/app/src/services/inbox-service.ts:93-97,136-140,335-337 | `InboxSendInput` accepts `parentAssignmentId`/`wbs`; replay equality compares them beside the actor (`verifiedCallerId`) and payload; insert passes them through. Context fallback stays `contextId ?? parent.contextId ?? parent.threadId ?? id`. |
| packages/app/src/services/a2a-task-service.ts:128-230 | `A2aAssignment` (id = inbox message id), `A2aConversationEvent`, `inboxContextId` fallback chain, `projectAssignment` (only `request` rows are assignments), `projectConversationEvent`, `A2aContextView` — the shared projection for 1750/1751/1752. |
| packages/app/src/services/a2a-task-service.ts:404,470-529 | `validateAssignmentLinks` runs before acceptance: WBS must be `<project>:<NNNN>` naming this project; parent assignment must exist, be visible to the caller, share the context, not be self and not cycle (64-hop bound). A refusal is `not-started` with no write. |
| packages/app/src/services/a2a-task-service.ts:531-546 | `contextView(contextId)` — thread read returning assignments and correlated conversation events; reading never claims work and a notification never becomes an assignment. |
| apps/server/tests/modules/a2a/threads.test.ts | R1 tests: three WBS-linked requests + a notification in one context, replay/conflict, invalid WBS/parent/context refusals; WBS file and verdict untouched. |
| packages/domain/tests/dao/migrations.test.ts | Migration journal counts updated for 0073/0074. |

Verification: `packages/domain` 419 dao tests pass (migrations 74 pass); `packages/app` inbox-service + a2a-task-service 60 pass; `apps/server` threads.test.ts 8 pass; typecheck clean (domain, app, server).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/a2a-task-service.ts:128, packages/app/src/services/a2a-task-service.ts:163, packages/app/src/services/a2a-task-service.ts:531, packages/app/src/services/inbox-service.ts:95, packages/domain/src/migrations.ts:2058 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/threads.test.ts tests/modules/a2a/worker-routes.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | packages/app/src/services/a2a-task-service.ts:470 | WBS link validation checks the `<project>:<wbs>` shape and this project's qualifier, not the task's existence in the corpus. | Resolve the WBS against the corpus reader when 1751 exposes the projection. |
| P4 | packages/app/src/services/a2a-task-service.ts:163 | Assignment projection treats only `request` rows as executable; a notification with a typo'd kind falls back to `chat` and stays a conversation event. | None — fail-safe toward non-executable. |

No blocker or major findings. R1 traceability evidenced by the typed cert; server a2a suite (91) and domain/app suites passed.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T02:10:45.951Z todo → wip (system)
- 2026-12-30T02:13:51.053Z wip → testing (system)
- 2026-12-30T02:13:52.107Z testing → done (system)

