---
schema_version: 1
name: Fix package boundary conflicts from conflict audit (F-0017, F-0018, F-0019)
status: todo
template: issue
created_at: 2026-12-01T08:05:02.242Z
updated_at: "2026-12-01T08:13:11.042Z"

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 3
---

## 1506. Fix package boundary conflicts from conflict audit (F-0017, F-0018, F-0019)

### Background

Bundled package-boundary fixes triaged from the full conflict audit (`/sp-dev-find --lens conflict --scope apps,packages,plugins,scripts --pillar all --mode full --resolve --auto`, 2026-12-01, HEAD `977aa221f`).

The preceding conflict-audit triage already fixed all 18 pure-doc, comment, template, and orphan-scratch findings directly (F-0001–F-0016, F-0020, F-0021) and left F-0022 (`docs/tasks/0072`–`0076`) historical. This task owns the three remaining code/export/manifest boundary defects across `packages/config`, `packages/domain`, and `packages/app`:

1. **F-0017 (`@gobing-ai/spur-config` core Node-builtin leak & phantom dep):** `packages/config/src/index.ts:1719-1720` re-exports `./projects` and `./slash-commands`, both of which import `node:os` and `node:path` — violating ADR-027's Workers-safe core split (`docs/03_ARCHITECTURE.md:90-94,166-167`, `docs/design/configuration-contracts.md:245`). Additionally, `packages/config/package.json:18-22` omits `@gobing-ai/ts-utils` from `dependencies` even though `index.ts:1,1484-1490`, `loader.ts:22`, `projects.ts:3`, and `slash-commands.ts:3` import it.
2. **F-0018 (cross-workspace deep relative imports in test):** `packages/app/tests/builder/emit-migration-sql.test.ts:16-17` imports `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` and `CLI_MIGRATIONS` via `../../../../packages/domain/src/...` instead of `@gobing-ai/spur-domain`, violating `AGENTS.md` and `docs/03_ARCHITECTURE.md:84`.
3. **F-0019 (`@gobing-ai/ts-db` in `packages/app` runtime `dependencies`):** `packages/app/package.json:47` lists `"@gobing-ai/ts-db": "catalog:"` under runtime `dependencies` even though `packages/app/src/` has zero `@gobing-ai/ts-db` imports (only `packages/app/tests/` imports it; `packages/domain` is the sole runtime `@gobing-ai/ts-db` consumer per ADR-011).

**Refine corrections (2026-12-01)**
- R1 (`@gobing-ai/ts-utils` env helpers) → verified `packages/config/src/index.ts:1476-1490` intentionally re-exports `getAppOptions`/`getEnvVar`/`getEnvVars`/`removeEnvVar`/`setEnvVar` from `@gobing-ai/ts-utils` as the Workers-safe env gateway (used by `apps/server/src/server-config.ts:1`); only `./projects` and `./slash-commands` import `node:os`/`node:path` → narrowed R1 to move `./projects` and `./slash-commands` out of core (noting `loader.ts:51` already re-exports `./projects`) and declare `@gobing-ai/ts-utils` in `packages/config/package.json`.
- R2 (`CLI_MIGRATIONS` export) → verified `packages/domain/src/index.ts:49` already exports `CLI_MIGRATIONS`; only `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` is missing from `packages/domain/src/index.ts` → updated R2/Design/Plan to export only `HISTORY_DIMENSION_MARTS_SCHEMA_SQL`.
- R3 (line number) → initial R3 cited `packages/app/package.json:41`; verified `"@gobing-ai/ts-db": "catalog:"` is at `packages/app/package.json:47` → corrected anchor to line 47.
- Concurrency/environment → verified single main worktree (`git worktree list`), zero `wip` tasks, `bun run check-deps` passing; note uncommitted doc/comment edits from the conflict-audit triage exist in the working tree with zero file overlap against 1506's targets.

### Requirements

- [ ] R1. Remove `export * from './projects'` and `export * from './slash-commands'` from `packages/config/src/index.ts:1719-1720`, add `export * from './slash-commands'` to `packages/config/src/loader.ts` (alongside existing `export * from './projects'` at line 51), declare `"@gobing-ai/ts-utils": "catalog:"` in `packages/config/package.json` `dependencies`, and update all callers across `apps/` and `packages/` to import `projects` / `slash-commands` symbols from `@gobing-ai/spur-config/loader` so `@gobing-ai/spur-config` core has zero `node:*` or `bun:*` imports (F-0017, ADR-027).
- [ ] R2. Export `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` from `packages/domain/src/index.ts` (alongside already-exported `CLI_MIGRATIONS`) and replace the deep relative imports in `packages/app/tests/builder/emit-migration-sql.test.ts:16-17` with `@gobing-ai/spur-domain` (F-0018).
- [ ] R3. Move `"@gobing-ai/ts-db": "catalog:"` from `dependencies` (`packages/app/package.json:47`) to `devDependencies` in `packages/app/package.json` and verify `bun run check-deps`, `bun run lint`, `bun run test-cf`, and affected workspace test suites pass (F-0019, ADR-011).
- [ ] R4. Add a regression test in `packages/config/tests/` that walks `packages/config/src/index.ts` and its transitive local imports and fails if any `node:*`, `bun:*`, or `yaml` import enters the `@gobing-ai/spur-config` core graph.

**Out of scope / non-goals:**
- Do not move or remove the `@gobing-ai/ts-utils` env gateway re-exports (`getAppOptions`, `getEnvVar`, `getEnvVars`, `removeEnvVar`, `setEnvVar`) from `packages/config/src/index.ts:1484-1490` — they are Workers-safe and intentionally hosted in core.
- Do not split `projects.ts` or `slash-commands.ts` into separate pure-vs-Node files unless a browser/Worker runtime caller is discovered (verified none exist in `apps/web/src/` or `apps/server/src/worker*.ts`).
- Do not modify historical tasks `docs/tasks/0072`–`0076` (F-0022 — explicitly left historical by operator).
- Do not touch the unrelated doc/comment/template edits already completed for F-0001–F-0016, F-0020, F-0021.

### Acceptance Criteria

```gherkin
Scenario: AC1 — @gobing-ai/spur-config core has zero Node/Bun/yaml imports and declares @gobing-ai/ts-utils (req: R1, R4)
  Given packages/config/src/index.ts no longer re-exports ./projects or ./slash-commands
  And packages/config/src/loader.ts re-exports both ./projects and ./slash-commands
  And packages/config/package.json declares "@gobing-ai/ts-utils": "catalog:" in dependencies
  When the core-portability regression test in packages/config/tests/ and bun run test-cf execute
  Then zero transitive local imports of packages/config/src/index.ts reference node:*, bun:*, or yaml
  And all workspace callers of projects and slash-commands compile cleanly under bun run typecheck

Scenario: AC2 — emit-migration-sql test imports from @gobing-ai/spur-domain with no deep relative cross-workspace paths (req: R2)
  Given HISTORY_DIMENSION_MARTS_SCHEMA_SQL and CLI_MIGRATIONS are exported from packages/domain/src/index.ts
  When packages/app/tests/builder/emit-migration-sql.test.ts is inspected and executed via bun test
  Then the file contains zero relative imports targeting packages/domain/src/
  And all tests in packages/app/tests/builder/emit-migration-sql.test.ts pass

Scenario: AC3 — @gobing-ai/ts-db is a devDependency in packages/app and all checks stay green (req: R3)
  Given "@gobing-ai/ts-db": "catalog:" is moved from dependencies to devDependencies in packages/app/package.json
  When bun run check-deps, bun run lint, and workspace tests for packages/config, packages/domain, and packages/app run
  Then packages/app/package.json dependencies does not contain @gobing-ai/ts-db
  And check-deps, lint, typecheck, and all workspace tests exit 0
```

### Q&A

- **Q1 (Operator triage, 2026-12-01):** Move `projects.ts` and `slash-commands.ts` out of `@gobing-ai/spur-config` core or amend ADR-027?
  **Decision (Closed — Operator):** Move `projects.ts` and `slash-commands.ts` out of `@gobing-ai/spur-config` core into `@gobing-ai/spur-config/loader`.
- **Q2 (Refine audit, 2026-12-01):** Should `@gobing-ai/ts-utils` env helpers (`getEnvVar`, `getEnvVars`, etc.) also move out of core?
  **Decision (Closed — Verified against tree):** No. `apps/server/src/server-config.ts:1` (Worker graph) imports `getAppOptions` and `buildConfigFromEnv` (which defaults to `getEnvVars()`) from `@gobing-ai/spur-config` core, and `@gobing-ai/ts-utils` env helpers have zero `node:*` imports. Declare `"@gobing-ai/ts-utils": "catalog:"` in `packages/config/package.json` `dependencies` so it is no longer a phantom dependency.
- **Q3 (Operator triage, 2026-12-01):** Remap or keep historical `docs/tasks/0072`–`0076` (`S0`/`S1`/`S2`)?
  **Decision (Closed — Operator):** Leave `0072`–`0076` historical (out of scope for 1506).

### Design

#### WHAT / WHY / WHERE

Three surgical package-boundary repairs restoring ADR-027 (Workers-safe config core), the `@gobing-ai/*` cross-workspace import invariant, and ADR-011 (sole `ts-db` runtime consumer in `packages/domain`).

#### Frozen names & API surface

No new public CLI commands, flags, or HTTP endpoints. Existing package export changes:
- **`@gobing-ai/spur-config` (`.`):** removes re-exports of `./projects` and `./slash-commands`. Keeps `spurConfigSchema`, `configSchema`, `buildConfigFromEnv`, `SPUR_ENV_VARS`, `DEFAULT_*`, `board-modules`, and the `@gobing-ai/ts-utils` env gateway (`getAppOptions`, `getEnvVar`, `getEnvVars`, `removeEnvVar`, `setEnvVar`).
- **`@gobing-ai/spur-config/loader` (`./loader`):** retains `export * from './projects'` (line 51) and adds `export * from './slash-commands'`.
- **`@gobing-ai/spur-domain` (`.`):** adds `export { HISTORY_DIMENSION_MARTS_SCHEMA_SQL } from './migration-sql.generated'` (alongside existing `CLI_MIGRATIONS` at `packages/domain/src/index.ts:49`).

#### Primary file / package targets

1. **R1 (`packages/config` + callers):**
   - `packages/config/src/index.ts:1719-1720` — remove `export * from './projects'` and `export * from './slash-commands'`.
   - `packages/config/src/loader.ts:51` — add `export * from './slash-commands';` right after `export * from './projects';`.
   - `packages/config/package.json:18-22` — add `"@gobing-ai/ts-utils": "catalog:"` to `dependencies`.
   - `docs/design/configuration-contracts.md:245` — update core dependency note from `zod only` to `zod + @gobing-ai/ts-utils (Workers-safe; no yaml, no node:*)` if checked by parity/docs audit.
   - **Callers to migrate from `@gobing-ai/spur-config` → `@gobing-ai/spur-config/loader`** (split mixed imports so core symbols stay on `@gobing-ai/spur-config` and `projects`/`slash-commands` symbols import from `@gobing-ai/spur-config/loader`):
     - `apps/cli/src/commands/mcp.ts:5`
     - `apps/cli/src/commands/projects.ts:17-24`
     - `apps/server/src/modules/a2a/index.ts:10`
     - `apps/server/src/modules/commands/index.ts:2`
     - `apps/server/src/modules/health/index.ts:22-23` (already imports from `@gobing-ai/spur-config/loader` at line 36 — merge there)
     - `apps/server/src/modules/integrations/handlers.ts:11`
     - `packages/app/src/evolution/cross-project-aggregator.ts:4`
     - `packages/app/src/services/a2a-remote-dialog.ts:1`
     - `packages/app/src/services/daily-summary.ts:12`
     - `packages/app/src/services/project-gateway-html.ts:1`
     - `packages/app/src/services/project-gateway.ts:1-7`
     - `packages/app/src/services/project-process.ts:5`
     - `packages/app/src/services/project-registry.ts:13-22`
     - `packages/app/src/services/project-start.ts:3`
     - `packages/app/src/services/project-stop.ts:1`
     - `packages/app/src/services/projects-summary.ts:9`
     - `packages/app/src/services/self-status.ts:3`
     - `packages/app/src/services/slash-commands-service.ts:4-10`
     - Test files: `apps/server/tests/{board-module-api,gateway-edge,mcp-e2e,modules/commands}.test.ts`, `apps/web/tests/board-base-path.heavy.test.ts`, `packages/app/tests/{evolution/cross-project-aggregator*,services/{a2a-*,project-gateway*,projects-summary,slash-commands-service}}.test.ts`, `packages/config/tests/{projects,projects-prefix,slash-commands}.test.ts` (verify with `bun run typecheck` to catch 100% of remaining importers).
   - **Regression test (R4):** add `packages/config/tests/core-portability.test.ts` that parses static `import`/`export ... from` specifiers recursively from `packages/config/src/index.ts` across local `./*` files and asserts zero `node:*`, `bun:*`, or `yaml` imports.
2. **R2 (`packages/domain` + `packages/app` test):**
   - `packages/domain/src/index.ts` — export `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` from `./migration-sql.generated`.
   - `packages/app/tests/builder/emit-migration-sql.test.ts:16-17` — replace both relative imports with `import { CLI_MIGRATIONS, HISTORY_DIMENSION_MARTS_SCHEMA_SQL } from '@gobing-ai/spur-domain';`.
3. **R3 (`packages/app/package.json`):**
   - `packages/app/package.json:47,61-64` — move `"@gobing-ai/ts-db": "catalog:"` from `dependencies` to `devDependencies`.

#### Anti-patterns (do NOT implement)

- Do **not** add a new `@gobing-ai/spur-config/projects` or `/slash-commands` subpath export when `./loader` already owns Node-only config concerns (`loader.ts:51` already exports `./projects`).
- Do **not** duplicate `projectEntrySchema` or `slashCommandsFileSchema` into two files.
- Do **not** run `bun install` unless lockfile drift requires it — moving an existing `"catalog:"` dep between `dependencies` and `devDependencies` or adding an already-cataloged workspace dep must be verified with `bun run check-deps`.
- Do **not** suppress Biome/TypeScript/rule checks.

#### Dependencies

`dependencies: []` — no upstream WBS dependencies; no downstream tasks depend on 1506.

### Plan

1. **R1/R4 — Isolate `@gobing-ai/spur-config` core:**
   - Remove `export * from './projects'` and `export * from './slash-commands'` from `packages/config/src/index.ts:1719-1720`.
   - Add `export * from './slash-commands';` to `packages/config/src/loader.ts` next to `export * from './projects';`.
   - Add `"@gobing-ai/ts-utils": "catalog:"` to `packages/config/package.json` `dependencies`.
   - Update all callers across `apps/` and `packages/` (listed in Design) to import `projects` / `slash-commands` symbols from `@gobing-ai/spur-config/loader`; confirm zero remaining TypeScript errors via `bun run typecheck`.
   - Add `packages/config/tests/core-portability.test.ts` verifying zero `node:*`, `bun:*`, or `yaml` imports in the transitive local import graph of `packages/config/src/index.ts`.
   - Sync `docs/design/configuration-contracts.md:245` core dependency note (`zod + @gobing-ai/ts-utils (Workers-safe; no yaml, no node:*)`).
2. **R2 — Fix cross-workspace relative imports in `emit-migration-sql.test.ts`:**
   - Export `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` from `packages/domain/src/index.ts`.
   - Update `packages/app/tests/builder/emit-migration-sql.test.ts:16-17` to import `CLI_MIGRATIONS` and `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` from `@gobing-ai/spur-domain`.
3. **R3 — Reclassify `@gobing-ai/ts-db` in `packages/app/package.json`:**
   - Move `"@gobing-ai/ts-db": "catalog:"` from `dependencies` (line 47) to `devDependencies`.
4. **Verify all gates & test suites:**
   - `(cd packages/config && bun test)`
   - `(cd packages/domain && bun test)`
   - `(cd packages/app && bun test tests/builder/emit-migration-sql.test.ts)`
   - `bun run check-deps`
   - `bun run lint`
   - `bun run test-cf`
   - `bun run test-pre-check`

### Root Cause

<!-- Verified underlying cause with file:line evidence. Fill once reproduced/isolated. -->

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: regression command(s), outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- ADR-011 (`docs/00_ADR.md:108`) — `packages/domain` is the sole `@gobing-ai/ts-db` consumer.
- ADR-027 (`docs/00_ADR.md:227`) — `@gobing-ai/spur-config` core/loader split for Cloudflare Workers portability.
- `docs/03_ARCHITECTURE.md:55,61-63,84,90-94,166-167` — package dependency and Worker-graph invariants.
- `docs/design/configuration-contracts.md:245` — `@gobing-ai/spur-config` core vs `./loader` contract.
- Source anchors: `packages/config/src/{index,loader,projects,slash-commands}.ts`, `packages/config/package.json`, `packages/domain/src/index.ts`, `packages/app/tests/builder/emit-migration-sql.test.ts:16-17`, `packages/app/package.json:47`.
- Concurrency check (2026-12-01): `git worktree list` = main only; `spur task list --status wip --json` = `[]`; uncommitted doc/comment fixes from preceding conflict-audit triage do not overlap 1506 targets.

### History
