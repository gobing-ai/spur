---
schema_version: 1
name: Support per-job scheduler enable switches
status: testing
template: standard
created_at: 2026-12-20T05:59:51.734Z
updated_at: "2026-12-20T06:04:40.665Z"

---

## 1632. Support per-job scheduler enable switches

### Background

Operators need to suspend individual declarative scheduled commands while leaving other jobs active and retaining the paused definitions. The scheduler switch previously applied to all entries.

### Requirements

- [ ] R1. Optional boolean enabled on declarative scheduler jobs, default active. Disabled definitions remain validated.
- [ ] R2. Skip disabled jobs in interval/cron registration and boot misfire catch-up; global scheduler disable takes precedence.
- [ ] R3. Gateway warms only projects with active jobs; update schema, docs and regression coverage.

### Acceptance Criteria

- [ ] AC1 — Omitted and true job switches schedule jobs, false switches preserve validated definitions without scheduling (req: R1).
- [ ] AC2 — Disabled jobs skip recurring and missed-run execution, and the global switch disables all scheduling (req: R2).
- [ ] AC3 — Gateway auto-warms projects with at least one active job and config schemas accept only boolean switches (req: R3).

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

- ts-libs: `bun run spur-check` PASS (3,317 tests and all rule gates); `bun run build` PASS.
- Spur focused: 93 server tests, 26 config tests, and 24 gateway tests pass. Server typecheck, changed-file Biome, Cloudflare test, build and CLI bundle pass.
- CLI end-to-end: `python3 /tmp/spur-scheduler-enable-e2e.py` PASS. Isolated projects with global off and global on used a default-active cron job and a disabled cron job, both with misfire windows. Artifact directory: `/var/folders/2g/398pfv8j1tj_zt78g_ty2r740000gn/T/spur-scheduler-e2e-6qotw4j6`. Active marker appeared only with global on; disabled marker never appeared.
- Spur full gate: 14,819 passed, 1 failed in `apps/web/tests/modules/integrations/useIntegrations.test.ts:271` (retry clears error before status resolves). The unchanged test also fails in isolation. Coverage certification cannot be issued for this run. No verify PASS or done transition claimed.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-20T06:04:38.758Z backlog → todo (system)
- 2026-12-20T06:04:39.643Z todo → wip (system)
- 2026-12-20T06:04:40.665Z wip → testing (system)

