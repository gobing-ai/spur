---
schema_version: 1
name: Adopt the reporting rule engine and exclude oversized generated files
status: done
template: feature-impl
created_at: 2026-12-23T06:05:37.523Z
updated_at: "2026-12-23T19:28:30.527Z"
feature_id: C5
priority: P1
tags:
  - rules
  - security
  - dependency
estimate_hours: 2

dependencies: ["1693", "1694"]
done_forced: "false"
done_reason: unforced close
---

## 1695. Adopt the reporting rule engine and exclude oversized generated files

### Background

Once `@gobing-ai/ts-rule-engine` reports oversized files, Spur's own `no-hardcoded-secrets` rule (`config/rules/structure/protected-files.yaml`) fails on a built tree, because generated bundles in `apps/` exceed 2 MB. Today those files are skipped without notice.

Depends on "Report oversized files from ts-rule-engine content scans" **and on the operator's npm release of it**. Do not start before the version is published. Spur consumes 0.9.7 through `workspaces.catalog` in the root `package.json`.

Covers feature scenario R11. Contract: `docs/design/change-set-secret-scan.md`. See §3.7.

### Requirements

- [x] R1. The root catalog pins the released engine version that reports oversized files, and the lockfile matches.
- [x] R2. `no-hardcoded-secrets` excludes only generated output over the cap, each entry with its reason in the YAML; no source path is excluded.
- [x] R3. The pre-check preset passes on a tree after `bun run build`, and still fails on a synthetic oversized source file.

### Acceptance Criteria

- [x] AC1 — Spur adopts the reporting engine with a passing gate on a built tree (req: R1, R2, R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Contract: `docs/design/change-set-secret-scan.md`. §3.7.

**Chosen:** bump plus named exclusions in one change, so the gate is never red between them. **Rejected:** lowering the rule's severity or suppressing `scan:oversized` (restores the silent pass); a wildcard over all build output (hides new paths).

Oversized in-scope files found on a built tree, 2026-12-22:

- `apps/cli/spur.js`: bundled CLI
- `apps/cli/web/_astro/BoardApp.*.js`: bundled web app; exclude `apps/cli/web/`
- `apps/{cli,web,server}/.pi-lens/cache/project-snapshot.json.gz`: local tool cache; exclude `.pi-lens/`

Re-measure after the bump: the list may have changed. `RuleService` already exits 1 on `kind: error`, so no service change is needed. Lockstep versioning means other `@gobing-ai/ts-*` catalog entries may need the same version; follow the existing entries.

### Plan

1. [x] Confirm the published version, update the catalog and run `bun install`.
2. [x] Run `bun run build`, then the pre-check preset, and list every `scan:oversized` finding.
3. [x] Add the exclusions with reasons. Investigate any path that is not generated instead of excluding it.
4. [x] Add a test beside `packages/app/tests/services/rule-service.test.ts`: an oversized in-scope file makes the run exit 1.
5. [x] Set the design status for the engine part to match what shipped.
6. [x] Acceptance proof for AC1, and the integrated proof for C5 after all three tasks land: `bun run build && bun run apps/cli/src/index.ts rule run --preset recommended-pre-check --json`, then `bun test plugins/sp/tests/gitmsg-secret-capture.test.ts plugins/sp/tests/changelog-capture.test.ts`. Expect exit 0 from each. Evidence is both outputs, recorded here.
7. [x] Run `bun run spur-check`.

### Solution

| File | Change |
| --- | --- |
| `package.json:38`, `bun.lock:227` | Adopt released lockstep ts-libs 0.9.8; dependency catalog and lockfile landed concurrently in `4f5a3b8d1d`. `bun install --frozen-lockfile` exit 0. |
| `config/rules/structure/protected-files.yaml:43` | Exclude the bundled CLI, copied Board distribution and machine-local Pi Lens cache, with reasons. The source include scope and error severity remain intact. |
| `packages/app/tests/services/rule-service.test.ts:181` | An in-scope 2,000,001-byte source fixture must return `scan:oversized`, `kind: error` and exit 1. |
| `docs/design/change-set-secret-scan.md:15` | Record released engine and adopted behavior. |

The upstream 0.9.8 release is GitHub Actions run 51414481416. On the old engine the new RuleService regression failed (exit code 0 instead of 1); after installation it passed. `bun run build` and `bun run --filter @gobing-ai/spur build:bundle` exited 0. The source-local recommended-pre-check initially found five oversized files, all generated: three Pi Lens snapshots, the CLI bundle and the Board JS bundle. `.spur/run/1695-precheck-before.json` records those findings. After named exclusions, the rebuilt tree passed 50 rules with zero findings (`.spur/run/1695-precheck-after.json`). A temporary oversized source file made the standing preset exit 1 with `no-hardcoded-secrets` / `scan:oversized` / `kind: error` (`.spur/run/1695-oversized-proof.json`); the fixture was removed. The gitmsg and changelog capture suite passed 25 tests, zero failures. The pipeline owns the final full gate (Plan step 7).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | package.json:38, bun.lock:437 |
| R2 | MET | config/rules/structure/protected-files.yaml:43 |
| R3 | MET | packages/app/tests/services/rule-service.test.ts:181, docs/design/change-set-secret-scan.md:148 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: C5

### History

- 2026-12-23T19:21:13.931Z todo → wip (system)
- 2026-12-23T19:22:38.606Z wip → testing (system)
- 2026-12-23T19:22:40.947Z testing → done (system)

