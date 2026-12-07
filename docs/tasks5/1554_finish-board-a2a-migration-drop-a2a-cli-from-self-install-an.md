---
schema_version: 1
name: Finish Board a2a migration, drop a2a-cli from self-install, and clean stale spur message residue
status: done
template: feature-impl
created_at: 2026-12-07T19:43:09.908Z
updated_at: "2026-12-07T20:33:48.927Z"
feature_id: G83
priority: P2
tags:
  - board
  - cleanup
  - docs
  - g82-followup
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1554. Finish Board a2a migration, drop a2a-cli from self-install, and clean stale spur message residue

### Background

Closes G82 post-release audit findings F5, F6, F7, F9, and F10. Board views (InboxView, MemberDetail, useIntegrations, A2aSequence) still referenced api.inbox.*, A2aSequence.tsx:1070 told users to run deleted spur message send, self-install.ts still installed external a2a-cli, and AGENTS.md, plugins/sp/README.md, agent.md, and fleet-e2e.ts retained stale spur message / sp_message_* references. Covers G83 R3.

### Requirements

- [x] R1. Expose remaining a2a.threads.{list,reply,read,members} procedures in packages/contracts/src/a2a.ts and apps/server/src/modules/a2a/threads.ts and migrate InboxView.tsx, MemberDetail.tsx, useIntegrations.ts, and A2aSequence.tsx defaults off api.inbox.*.
- [x] R2. Update A2aSequence.tsx:1070 empty-state hint (and its test) off deleted spur message send.
- [x] R3. Remove external a2a-cli installation entry from packages/app/src/services/self-install.ts and related tests.
- [x] R4. Clean stale spur message and sp_message_* references in AGENTS.md, plugins/sp/README.md, plugins/sp/skills/spur-cli/references/agent.md, and scripts/commands/fleet-e2e.ts.

### Acceptance Criteria

- [x] AC1 — Board UI finishes a2a migration, self-install drops a2a-cli, and stale spur message residue is removed (req: R1, R2, R3, R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen approach: reuse the shared handlers in apps/server/src/modules/inbox/handlers.ts behind a2a.threads.* so Board UI reads/writes exclusively through api.a2a.*, fix the live UI hint in A2aSequence.tsx, remove the external a2a-cli installer from self-install.ts (native Bun fetch replaced it in 1546), and update stale docs/E2E labels.

### Plan

1. Add a2a.threads.{list,reply,read,members} to packages/contracts/src/a2a.ts and apps/server/src/modules/a2a/threads.ts.
2. Migrate InboxView.tsx, MemberDetail.tsx, useIntegrations.ts, and A2aSequence.tsx (including line 1070 hint) to api.a2a.*.
3. Remove a2a-cli installer from packages/app/src/services/self-install.ts and update tests.
4. Update AGENTS.md, plugins/sp/README.md, plugins/sp/skills/spur-cli/references/agent.md, and scripts/commands/fleet-e2e.ts.

### Solution

- Added `a2a.threads.{list,reply,read,members}` to `packages/contracts/src/a2a.ts` (exporting shared schemas with TSDoc from `packages/contracts/src/inbox.ts`) and implemented handlers in `apps/server/src/modules/a2a/threads.ts`.
- Migrated `apps/web/src/modules/projects/InboxView.tsx`, `MemberDetail.tsx`, `apps/web/src/modules/integrations/useIntegrations.ts`, and `A2aSequence.tsx` defaults off `api.inbox.*` onto `api.a2a.*`, and updated `A2aSequence.tsx:1070` (plus `a2a-sequence.test.tsx`, `integrations-module.test.tsx`, `useIntegrations.test.ts`) off retired `spur message send`.
- Removed external `a2a-cli` installation from `packages/app/src/services/self-install.ts` (and updated `self-install.test.ts`).
- Cleaned stale `spur message` / `sp_message_*` references in `AGENTS.md:258`, `plugins/sp/README.md:525`, `plugins/sp/skills/spur-cli/references/agent.md:23`, and `scripts/commands/fleet-e2e.ts:2888,2924,2929`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/contracts/src/a2a.ts`, `apps/server/src/modules/a2a/threads.ts`, `InboxView.tsx`, `MemberDetail.tsx`, `useIntegrations.ts`, `A2aSequence.tsx` migrated to `a2a.*` |
| R2 | MET | `apps/web/src/modules/integrations/A2aSequence.tsx:1070` and `a2a-sequence.test.tsx:683` updated off `spur message send` |
| R3 | MET | `packages/app/src/services/self-install.ts` removed `a2a` installer; `self-install.test.ts` (13/13 pass) |
| R4 | MET | `AGENTS.md:258`, `plugins/sp/README.md:525`, `plugins/sp/skills/spur-cli/references/agent.md:23`, `scripts/commands/fleet-e2e.ts:2888,2924,2929` updated |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Board UI finishes a2a migration, self-install drops a2a-cli, and stale spur message residue is removed | MET | test | `apps/web/tests/modules/integrations/` (116 pass), `inbox-view.test.ts` (pass), `plugins/sp/tests/cli-surface-parity.test.ts` (34 pass), `packages/app/tests/services/self-install.test.ts` (13 pass) |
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

- 2026-12-07T19:51:33.430Z todo → wip (system)
- 2026-12-07T19:51:34.497Z wip → testing (system)
- 2026-12-07T20:33:48.822Z testing → done (system)

