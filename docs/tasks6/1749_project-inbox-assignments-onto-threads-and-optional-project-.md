---
schema_version: 1
name: Project inbox assignments onto threads and optional project work
status: todo
template: standard
created_at: 2026-12-29T20:18:16.259Z
updated_at: "2026-12-29T22:08:41.503Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1748"]
estimate_hours: 10
---

## 1749. Project inbox assignments onto threads and optional project work

### Background

SP-FLEET-002 · Feature G95 R3. A completed agent turn does not establish corpus completion. Keep verification evidence independent. See packages/app/src/services/a2a-task-service.ts:1189 and docs/design/universal-agent-fleet.md:52.

**Refine corrections (2026-12-29)**

- A task link is ambiguous → A2aTaskService.send at line 297 treats message.taskId as continuation → give parent and WBS links separate fields.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Keep operational work distinct from project completion. When all three turns return evidence and the operator opens their context, one thread shows the notification without a fourth assignment and the WBS still requires its original verification.

Scope boundary. Keep corpus promotion, automatic verification and new queues out of this projection.

### Acceptance Criteria

- [ ] AC1 — Keep operational work distinct from project completion (req: R1)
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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

