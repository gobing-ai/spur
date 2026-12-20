---
schema_version: 1
name: Support per-job scheduler enable switches
status: done
template: standard
created_at: 2026-12-20T05:59:51.734Z
updated_at: "2026-12-20T07:45:52.152Z"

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

Keep normalization and validation in ts-infra. The optional boolean is preserved in resolved definitions, with omission treated as active by consumers. Spur checks the flag before registration and boot catch-up; the gateway uses the merged config to find active jobs. The initial compatibility fallback for ts-infra 0.9.5 was removed after upgrading to 0.9.6; Spur consumes the upstream job flag directly. If config loading fails, suspend custom scheduling. Existing queued jobs can complete. The global switch takes precedence in server bootstrap.

### Plan

- [x] Add upstream job switch and normalization validation.
- [x] Preserve the switch in Spur schemas and apply the execution and gateway gates.
- [x] Update owning documentation and config example.
- [x] Complete verification and record outcomes.

### Solution

| Site | Change |
| --- | --- |
| ts-libs/packages/infra/src/scheduler/types.ts and application-node.ts | Optional flag, strict boolean validation and preserved definitions. |
| apps/server/src/serve.ts | Skip disabled jobs in registration and catch-up using the resolved upstream job flag. |
| apps/server/src/server-config.ts | Respect the global YAML switch. |
| packages/app/src/services/project-gateway.ts | Warm only projects with active jobs. |
| packages/config/src/index.ts and apps/cli/schemas/spur-config.schema.json | Preserve and validate per-job flag. |
| config/config.example.yaml and docs/design/server-contracts.md, project-gateway.md | Document the switches and effective behavior. |

Forced re-verification removed the obsolete compatibility type and merged-config flag map in `apps/server/src/serve.ts:1018` now that ts-infra 0.9.6 preserves job flags. This resolves the original P4 review finding. The Integrations retry test (`apps/web/tests/modules/integrations/useIntegrations.test.ts:270`) now waits for loading to finish before asserting that the error cleared and status was returned.

Additional fixes required by the integrated gate:

- The 0.9.6 dependency upgrade left the existing Kev plain-JSON transport patch behind. Ported it to the current installed package in `patches/@gobing-ai%2Fts-ai-decision@0.9.6.patch` and fixed upstream ts-ai-decision with a large-body regression test (commit `99a80b13` in ts-libs). The installed provider passes a real local HTTP request whose server rejects compressed bodies.
- The member-delivery tests in `apps/cli/tests/commands/agent/member-dispatch.test.ts` now isolate host coding-agent discovery from the actual CLI member-delivery rendering. All original assertions remain.
- The three fleet scratch scaffold callers in `scripts/commands/fleet-e2e.ts` now merge the declared fleet and executor into the existing agent mapping, preventing a duplicate YAML key. Both performance and matrix test files pass.

- The new decision-status live-card reconciliation from the preceding settings commit lacked CLI coverage. The registered-backend test now exercises the actual `decision status --json` command with server-provided maker configuration, routing, decision rows and retained ledger evidence (`apps/cli/tests/commands/noun-status.test.ts:126`). The canonical gate measures `apps/cli/src/commands/decision.ts` at 98.53% line coverage and 95.24% function coverage.

The remaining Kev wire fixture now retains its strict uncompressed-body rejection, with an explanatory comment in `packages/app/tests/decision/decision-service.test.ts:585`. The real wire regression passed against the patched installed provider.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | @gobing-ai/ts-infra `packages/infra/src/application-node.ts` line 150 validates boolean and retains flags; `packages/config/tests/config-schemas.test.ts:19` passes optional and explicit values. |
| R2 | MET | `apps/server/src/serve.ts:334`, `apps/server/src/serve.ts:467` skip disabled jobs; `apps/server/src/server-config.ts:84` honors the global switch. Server suite 93 tests PASS. |
| R3 | MET | `packages/app/src/services/project-gateway.ts:668` filters by active jobs; `apps/cli/schemas/spur-config.schema.json:127` and `docs/design/server-contracts.md:101` document and validate the flag; gateway and config suites PASS. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/server/tests/serve.test.ts:3337` real queue round-trip proves omitted and explicit true run while explicit false does not; @gobing-ai/ts-infra `packages/infra/tests/application-node.test.ts` line 901 and line 1030 prove preservation and validation. |
| AC2 | MET | test | `apps/server/tests/serve.test.ts:3686` and `apps/server/tests/server-config.test.ts:16` pass; source CLI end-to-end log (local artifact `.spur/run/1632-reverify-e2e.log` lines 2-3) proves global off has no rows, global on executes only the active job. |
| AC3 | MET | test | `packages/app/tests/services/project-gateway.test.ts:429` and `packages/config/tests/config-schemas.test.ts:19` pass, including all-disabled projects and non-boolean flags. Canonical Spur gate: 14820 passed, 0 failed; 98.96% line and 99.06% function coverage; all 52 pre/post rules passed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Priority | Dimension | Location | Finding |
| --- | --- | --- | --- |
| P4 | Architecture | `apps/server/src/serve.ts:1018` | Resolved previous compatibility finding: ts-infra 0.9.6 owns the job switch directly. |
| P4 | Functional, SECUA, architecture | `apps/server/src/serve.ts:334`, `apps/server/src/serve.ts:467`, `packages/app/src/services/project-gateway.ts:668` | No open task findings. The enable switches, global precedence, and gateway admission match the requirements and tested behavior. |

Full-gate remediation preserves the original assertions and fixes the host-probe coupling, duplicate fleet configuration key, integration retry race, and Kev transport regression. The temporary Bun patch is the released-package copy of the upstream fix and can be retired after the next ts-libs release is consumed.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-20T06:04:38.758Z backlog → todo (system)
- 2026-12-20T06:04:39.643Z todo → wip (system)
- 2026-12-20T06:04:40.665Z wip → testing (system)
- 2026-12-20T06:56:27.206Z testing → wip (system)
- 2026-12-20T06:58:49.237Z wip → testing (system)
- 2026-12-20T06:58:49.810Z testing → done (system)

### Notes

**Historical verification before forced re-verification**

- ts-libs: `bun run spur-check` PASS (3,317 tests and all rule gates); `bun run build` PASS.
- Spur focused: 93 server tests, 26 config tests, and 24 gateway tests pass. Server typecheck, changed-file Biome, Cloudflare test, build and CLI bundle pass.
- CLI end-to-end: `python3 /tmp/spur-scheduler-enable-e2e.py` PASS. Isolated projects with global off and global on used a default-active cron job and a disabled cron job, both with misfire windows. Artifact directory: `/var/folders/2g/398pfv8j1tj_zt78g_ty2r740000gn/T/spur-scheduler-e2e-6qotw4j6`. Active marker appeared only with global on; disabled marker never appeared.
- Prior Spur full gate: 14,819 passed, 1 failed in `apps/web/tests/modules/integrations/useIntegrations.test.ts:271` (retry clears error before status resolves); the unchanged test also fails in isolation. Coverage certification cannot be issued for that run.
- This pipeline run: incremental gate light-tier PASS (49 rules; token DEFERRED); the full integrated gate is owed at feature/batch scope.

**Forced re-verification (all five dimensions)**

- `.spur/run/1632-verify-answer.txt` and `.spur/run/1632-verdict.json` were regenerated in full by this verification pass. All 3 requirements and 3 acceptance criteria are MET; verdict PASS.
- `.spur/run/1632-reverify-gate.log:768-773` records 14,820 tests passing, no failures, and post-check PASS. Certified run `fffc9b19-d090-4f32-af5b-ae7945dabd57` reports 98.96% lines and 99.06% functions; decision command coverage 98.53% lines.
- `.spur/run/1632-reverify-upstream.log:245-248` records 3,318 tests passing, no failures. Upstream build, Spur build, CLI bundle, Cloudflare check and `.spur/run/1632-reverify-e2e.log:2-3` passed.
- Shippable: N/A (no feature context). Task was already done and wrapped; forced verification refreshed evidence without reopening its lifecycle.

**Pre-commit shippability recheck**

- Source-local `spur feature check A2 --verify` PASS, receipt `run_3958a0f5-3ce4-4602-95f1-9a03a3c50c49`; strict `feature check A2 --as done --strict` PASS with no findings. All 13 feature verification stages passed, including 14,820 standard tests, 64 repo-wide tests, 184 heavy tests with 1 pre-existing conditional skip, and 0 failures.
- Coverage re-certified for the final tree under run `7d435c64-5695-403b-8955-f0c4e6dba088`. The task itself has no feature_id; the existing embedded job queue and scheduler feature A2 was independently verified for shippability.
- Updated `.spur/run/1632-verify-answer.txt` and `.spur/run/1632-verdict.json` to include the fresh feature gate. No additional commit made.

