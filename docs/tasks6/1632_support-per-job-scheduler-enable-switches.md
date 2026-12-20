---
schema_version: 1
name: Support per-job scheduler enable switches
status: done
template: standard
created_at: 2026-12-20T05:59:51.734Z
updated_at: "2026-12-20T06:58:49.813Z"

done_forced: "false"
done_reason: unforced close
---

## 1632. Support per-job scheduler enable switches

### Background

Operators need to suspend individual declarative scheduled commands while leaving other jobs active and retaining the paused definitions. The scheduler switch previously applied to all entries.

### Requirements

- [x] R1. Optional boolean enabled on declarative scheduler jobs, default active. Disabled definitions remain validated.
- [x] R2. Skip disabled jobs in interval/cron registration and boot misfire catch-up; global scheduler disable takes precedence.
- [x] R3. Gateway warms only projects with active jobs; update schema, docs and regression coverage.

### Acceptance Criteria

- [x] AC1 — Omitted and true job switches schedule jobs, false switches preserve validated definitions without scheduling (req: R1).
- [x] AC2 — Disabled jobs skip recurring and missed-run execution, and the global switch disables all scheduling (req: R2).
- [x] AC3 — Gateway auto-warms projects with at least one active job and config schemas accept only boolean switches (req: R3).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Keep normalization and validation in ts-infra. The optional boolean is preserved in resolved definitions, with omission treated as active by consumers. Spur checks the flag before registration and boot catch-up; the gateway uses the merged config to find active jobs. Until the upstream release is consumed, use the merged configuration flag as a fallback for ts-infra 0.9.5. If config loading fails, suspend custom scheduling. Existing queued jobs can complete. The global switch takes precedence in server bootstrap.

### Plan

- [x] Add upstream job switch and normalization validation.
- [x] Preserve the switch in Spur schemas and apply the execution and gateway gates.
- [x] Update owning documentation and config example.
- [ ] Complete verification and record outcomes.

### Solution

| Site | Change |
| --- | --- |
| ts-libs/packages/infra/src/scheduler/types.ts and application-node.ts | Optional flag, strict boolean validation and preserved definitions. |
| apps/server/src/serve.ts | Skip disabled jobs in registration and catch-up; preserve flag with installed dependency compatibility. |
| apps/server/src/server-config.ts | Respect the global YAML switch. |
| packages/app/src/services/project-gateway.ts | Warm only projects with active jobs. |
| packages/config/src/index.ts and apps/cli/schemas/spur-config.schema.json | Preserve and validate per-job flag. |
| config/config.example.yaml and docs/design/server-contracts.md, project-gateway.md | Document the switches and effective behavior. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/config/src/index.ts:1390, packages/config/tests/config-schemas.test.ts:22, apps/cli/schemas/spur-config.schema.json:127 |
| R2 | MET | apps/server/src/serve.ts:341, apps/server/src/serve.ts:474, apps/server/src/server-config.ts:84 |
| R3 | MET | packages/app/src/services/project-gateway.ts:668, docs/design/server-contracts.md:101, packages/app/tests/services/project-gateway.test.ts:435 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bun run test-pre-check (PASS) |
| AC2 | MET | command | bun run test-pre-check (PASS) |
| AC3 | MET | command | bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | apps/server/src/serve.ts:272 | `ts-infra` compatibility intersection retained for the job `enabled` flag | Remove once the upstream package exposes the flag. |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-20T06:04:38.758Z backlog → todo (system)
- 2026-12-20T06:04:39.643Z todo → wip (system)
- 2026-12-20T06:04:40.665Z wip → testing (system)
- 2026-12-20T06:56:27.206Z testing → wip (system)
- 2026-12-20T06:58:49.237Z wip → testing (system)
- 2026-12-20T06:58:49.810Z testing → done (system)

