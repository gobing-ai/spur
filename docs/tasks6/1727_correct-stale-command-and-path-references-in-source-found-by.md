---
schema_version: 1
name: Correct stale command and path references in source found by the conflict audit
status: done
template: issue
created_at: 2026-12-26T07:54:44.342Z
updated_at: "2026-12-26T17:08:33.889Z"

feature_id: H11
ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1727. Correct stale command and path references in source found by the conflict audit

### Background

Captured from the creation title: "Correct stale command and path references in source found by the conflict audit".

### Requirements

- [x] R1 Settings → Configuration shows an existing command when the global config is missing (no `spur self init --global`).
- [x] R2 Generated-file headers name `spur builder emit-migration-sql` and `spur builder emit-board-types`; generated outputs are regenerated from the emitters.
- [x] R3 Source comments cite existing verbs and CLI module paths (`task-service.ts`, `feature-transition.ts`, `rule-service.ts`, `gateway-event-log.ts`, `done-transition-guard.ts`, `workflow-inventory.ts`, `workflow-resolver.ts`).

### Acceptance Criteria

- [x] AC1 When the global config file is missing, Settings → Configuration shows `spur self init` and no `--global` flag.
- [x] AC2 The generated files' headers name `spur builder emit-migration-sql` and `spur builder emit-board-types`, and the committed files equal what the emitters render.
- [x] AC3 [docs-only] The comments in the seven source files named in R3 cite verbs and module paths that exist.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

- [x] Replace the nonexistent `self init --global` hint with `spur self init`, which seeds a missing global config
- [x] Point both emitters at `spur builder emit-*` and regenerate their outputs
- [x] Correct the seven source comments
- [x] Run the task gate

### Root Cause

<!-- For issue/bug tasks: the verified underlying cause, with a `file:line` anchor. -->

### Solution

Applied from the 2026-12-25 conflict audit; landed in 5a885de579.

- Settings shows `spur self init`, which seeds a missing global config.
- Emitters and their generated outputs name `spur builder emit-*`.
- Seven stale source comments corrected.
- Operator-approved follow-up (2026-12-26): H1 acceptance criteria use the current batch commands, ADR-051 has a current reading on the removed top-level aliases, and stale paths and retired commands in the ADR, `03` and the design satellites are corrected or marked historical.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/web/src/modules/settings/ConfigView.tsx:186, apps/web/tests/modules/settings/config-view.test.tsx:1 |
| R2 | MET | packages/app/src/builder/emit-migration-sql.ts:30, packages/app/src/builder/emit-board-types.ts:38, packages/domain/src/migration-sql.generated.ts:1, apps/cli/board/index.d.ts:1, apps/cli/board/kit/module-kit/index.d.ts:1 |
| R3 | MET | packages/app/src/services/task-service.ts:382, packages/app/src/services/feature-transition.ts:69, packages/app/src/services/rule-service.ts:333, packages/app/src/services/gateway-event-log.ts:28, packages/app/src/services/done-transition-guard.ts:13, packages/app/src/workflow/workflow-inventory.ts:5, packages/app/src/workflow/workflow-resolver.ts:308 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | static-ref | apps/cli/src/commands/task/update.ts:122, apps/cli/src/commands/feature/sync.ts:54, apps/cli/src/commands/self/serve.ts:169, packages/app/src/services/task-transition.ts:266, apps/cli/src/commands/workflow/show.ts:76, apps/cli/src/commands/workflow/validate.ts:14 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | stale-cli-test-headers | — | apps/cli/tests/commands/feature/list.test.ts:2 |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-26T08:12:37.729Z backlog → todo (system)
- 2026-12-26T08:12:38.240Z todo → wip (system)
- 2026-12-26T17:08:32.053Z wip → testing (system)
- 2026-12-26T17:08:33.469Z testing → done (system)

