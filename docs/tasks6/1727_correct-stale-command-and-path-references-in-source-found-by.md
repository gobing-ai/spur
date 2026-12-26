---
schema_version: 1
name: Correct stale command and path references in source found by the conflict audit
status: wip
template: issue
created_at: 2026-12-26T07:54:44.342Z
updated_at: "2026-12-26T08:20:47.832Z"

feature_id: H11
ac_altitude: task-local
---

## 1727. Correct stale command and path references in source found by the conflict audit

### Background

Captured from the creation title: "Correct stale command and path references in source found by the conflict audit".

### Requirements

1. Settings → Configuration shows an existing command when the global config is missing (no `spur self init --global`).
2. Generated-file headers name `spur builder emit-migration-sql` and `spur builder emit-board-types`; generated outputs are regenerated from the emitters.
3. Source comments cite existing verbs and CLI module paths (`task-service.ts`, `feature-transition.ts`, `rule-service.ts`, `gateway-event-log.ts`, `done-transition-guard.ts`, `workflow-inventory.ts`, `workflow-resolver.ts`).

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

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

Applied from the 2026-12-25 conflict audit (findings C1-C3).

- Settings shows `spur self init`, which seeds a missing global config.
- Emitters and their generated outputs name `spur builder emit-*`.
- Seven stale source comments corrected.

### Testing

2026-12-26, outside the command sandbox:

- `bun run test`: 15850 pass, 0 fail
- post-check rules: 2 passed; pre-check rules: 50 passed
- `biome check .` and `bun run typecheck`: pass
- After the final formatting-only edit: emitter failure suite, biome, typecheck and pre-check rerun, all pass; the full suite was not rerun.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-26T08:12:37.729Z backlog → todo (system)
- 2026-12-26T08:12:38.240Z todo → wip (system)

