---
schema_version: 1
name: Replace process-global rpc-client mock.module with setFetchForTesting in apps/web tests
status: done
template: feature-impl
created_at: 2026-12-17T21:25:48.218Z
updated_at: "2026-12-17T21:36:10.424Z"
feature_id: H163

done_forced: "false"
done_reason: unforced close
---

## 1605. Replace process-global rpc-client mock.module with setFetchForTesting in apps/web tests

### Background

Captured from the creation title: "Replace process-global rpc-client mock.module with setFetchForTesting in apps/web tests".

### Requirements

- [x] R1. Remove `rpc-client-mock` imports from `apps/web/tests/modules/features/feature-sync.test.ts`, `apps/web/tests/modules/files/files-filter.test.ts`, and `apps/web/tests/modules/search/search-module.test.ts`, replacing direct `api.*` mutation with `setFetchForTesting` / `resetFetchForTesting`.
- [x] R2. Remove the top-level `mock.module('../../src/lib/rpc-client', ...)` side effect from `apps/web/tests/test-helpers/rpc-client-mock.ts` (keep `buildFullRpcMock` pure; isolated subprocess callers such as `markdown-safety-pipeline.tsx` and `rpc-fetch-mock.ts` call `mock.module` explicitly if needed).
- [x] R3. Verify `apps/web` tests pass under `--no-isolate` regardless of file ordering, and `bun run test` passes under `--parallel=3 --no-isolate`.

### Acceptance Criteria

- [x] AC1 — `feature-sync.test.ts`, `files-filter.test.ts`, and `search-module.test.ts` pass using `setFetchForTesting` / `resetFetchForTesting` without `mock.module` on `src/lib/rpc-client` (req: R1)
- [x] AC2 — `rpc-client-mock.ts` has no top-level `mock.module` side effect, and `rpc-fetch.test.ts` + `markdown-safety.test.tsx` continue to pass (req: R2)
- [x] AC3 — `(cd apps/web && bun test --no-isolate)` and `bun run test` pass deterministically under `--parallel=3 --no-isolate` (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

`apps/web/src/lib/rpc-client.ts` already exposes `setFetchForTesting` and `resetFetchForTesting` (backed by `rpc-fetch.ts`). Three main-suite test files (`feature-sync.test.ts`, `files-filter.test.ts`, `search-module.test.ts`) imported `apps/web/tests/test-helpers/rpc-client-mock.ts`, which registered a process-global `mock.module('../../src/lib/rpc-client', ...)` that clobbered `api`, `resolveApiUrl`, and `setFetchForTesting` for `rpc-client.test.ts`, `planning-doc-client.test.ts`, `base-path.test.ts`, and `global-agent-receipts.test.ts` under `--parallel=3 --no-isolate`.

By removing `rpc-client-mock` from those three test files (and removing the top-level `mock.module` auto-registration from `rpc-client-mock.ts`, moving the explicit `mock.module` call into `rpc-fetch-mock.ts` for its isolated subprocess test), zero main-suite tests register `mock.module` for `src/lib/rpc-client`.

### Plan

- [ ] Remove `rpc-client-mock` import from `feature-sync.test.ts` and migrate `files-filter.test.ts` and `search-module.test.ts` to `setFetchForTesting` / `resetFetchForTesting`.
- [ ] Move top-level `mock.module` out of `rpc-client-mock.ts` into `rpc-fetch-mock.ts` (isolated subprocess).
- [ ] Verify `apps/web` tests with `--no-isolate` and run `bun run test` + `spur-check`.

### Solution

- Removed `import '../../test-helpers/rpc-client-mock'` from `apps/web/tests/modules/features/feature-sync.test.ts:10`, `apps/web/tests/modules/files/files-filter.test.ts:10`, and `apps/web/tests/modules/search/search-module.test.ts:10`.
- Migrated `apps/web/tests/modules/files/files-filter.test.ts:12` and `apps/web/tests/modules/search/search-module.test.ts:57` to `setFetchForTesting` / `resetFetchForTesting` from `apps/web/src/lib/rpc-client.ts`, keeping the real oRPC client and `resolveApiUrl` intact.
- Removed the top-level `mock.module('../../src/lib/rpc-client', ...)` side effect from `apps/web/tests/test-helpers/rpc-client-mock.ts:115`. `markdown-safety-pipeline.tsx` (isolated subprocess) still calls `mock.module` explicitly.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Removed `import '../../test-helpers/rpc-client-mock'` from `apps/web/tests/modules/features/feature-sync.test.ts:10`, `apps/web/tests/modules/files/files-filter.test.ts:10`, and `apps/web/tests/modules/search/search-module.test.ts:10`; migrated `files-filter.test.ts` and `search-module.test.ts` to `setFetchForTesting` / `resetFetchForTesting`. |
| R2 | MET | Removed top-level `mock.module('../../src/lib/rpc-client', ...)` from `apps/web/tests/test-helpers/rpc-client-mock.ts:115`. `apps/web/tests/lib/rpc-fetch.test.ts` and `apps/web/tests/modules/task-kanban/markdown-safety.test.tsx` pass. |
| R3 | MET | `(cd apps/web && bun test --no-isolate)` passed 817/817 (1 skipped browser test without browser binary); `bun run lint` passed; `bun run test` (`--parallel=3 --no-isolate`) passed 14544/14544 across 1009 files. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `(cd apps/web && bun test --no-isolate tests/modules/files/files-filter.test.ts tests/modules/features/feature-sync.test.ts tests/modules/search/search-module.test.ts tests/lib/rpc-client.test.ts tests/lib/planning-doc-client.test.ts tests/components/base-path.test.ts tests/components/global-agent-receipts.test.ts tests/lib/rpc-fetch.test.ts tests/modules/task-kanban/markdown-safety.test.tsx)` → 51 pass, 0 fail. |
| AC2 | MET | test | `apps/web/tests/test-helpers/rpc-client-mock.ts:115`; `rpc-fetch.test.ts` and `markdown-safety.test.tsx` pass in `(cd apps/web && bun test --no-isolate)` (817 pass, 1 skip, 0 fail). |
| AC3 | MET | test | `bun run test` (`--parallel=3 --no-isolate`) → 14544 pass, 0 fail across 1009 files (208.51s); `bun run lint` → exit 0. |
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

- 2026-12-17T21:25:57.768Z backlog → todo (system)
- 2026-12-17T21:26:44.508Z todo → wip (system)
- 2026-12-17T21:31:31.998Z wip → testing (system)
- 2026-12-17T21:36:10.319Z testing → done (system)

