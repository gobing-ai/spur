---
schema_version: 1
name: Adopt the reporting rule engine and exclude oversized generated files
status: todo
template: feature-impl
created_at: 2026-12-23T06:05:37.523Z
updated_at: "2026-12-23T06:06:20.966Z"
feature_id: C5
priority: P1
tags:
  - rules
  - security
  - dependency
estimate_hours: 2

dependencies: ["1693", "1694"]
---

## 1695. Adopt the reporting rule engine and exclude oversized generated files

### Background

Once `@gobing-ai/ts-rule-engine` reports oversized files, Spur's own `no-hardcoded-secrets` rule (`config/rules/structure/protected-files.yaml`) fails on a built tree, because generated bundles in `apps/` exceed 2 MB. Today those files are skipped without notice.

Depends on "Report oversized files from ts-rule-engine content scans" **and on the operator's npm release of it**. Do not start before the version is published. Spur consumes 0.9.7 through `workspaces.catalog` in the root `package.json`.

Covers feature scenario R11. Contract: `docs/design/change-set-secret-scan.md`. See §3.7.

### Requirements

- [ ] R1. The root catalog pins the released engine version that reports oversized files, and the lockfile matches.
- [ ] R2. `no-hardcoded-secrets` excludes only generated output over the cap, each entry with its reason in the YAML; no source path is excluded.
- [ ] R3. The pre-check preset passes on a tree after `bun run build`, and still fails on a synthetic oversized source file.

### Acceptance Criteria

- [ ] AC1 — Spur adopts the reporting engine with a passing gate on a built tree (req: R1, R2, R3)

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

1. Confirm the published version, update the catalog and run `bun install`.
2. Run `bun run build`, then the pre-check preset, and list every `scan:oversized` finding.
3. Add the exclusions with reasons. Investigate any path that is not generated instead of excluding it.
4. Add a test beside `packages/app/tests/services/rule-service.test.ts`: an oversized in-scope file makes the run exit 1.
5. Set the design status for the engine part to match what shipped.
6. Acceptance proof for AC1, and the integrated proof for C5 after all three tasks land: `bun run build && bun run apps/cli/src/index.ts rule run --preset recommended-pre-check --json`, then `bun test plugins/sp/tests/gitmsg-secret-capture.test.ts plugins/sp/tests/changelog-capture.test.ts`. Expect exit 0 from each. Evidence is both outputs, recorded here.
7. Run `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: C5

### History
