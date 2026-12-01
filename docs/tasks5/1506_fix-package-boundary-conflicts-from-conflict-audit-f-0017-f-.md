---
schema_version: 1
name: Fix package boundary conflicts from conflict audit (F-0017, F-0018, F-0019)
status: done
template: issue
created_at: 2026-12-01T08:05:02.242Z
updated_at: "2026-12-01T18:19:02.761Z"

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 3
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Remove `export * from './projects'` and `export * from './slash-commands'` from `packages/config/src/index.ts:1719-1720`, add `export * from './slash-commands'` to `packages/config/src/loader.ts` (alongside existing `export * from './projects'` at line 51), declare `"@gobing-ai/ts-utils": "catalog:"` in `packages/config/package.json` `dependencies`, and update all callers across `apps/` and `packages/` to import `projects` / `slash-commands` symbols from `@gobing-ai/spur-config/loader` so `@gobing-ai/spur-config` core has zero `node:*` or `bun:*` imports (F-0017, ADR-027).
- [x] R2. Export `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` from `packages/domain/src/index.ts` (alongside already-exported `CLI_MIGRATIONS`) and replace the deep relative imports in `packages/app/tests/builder/emit-migration-sql.test.ts:16-17` with `@gobing-ai/spur-domain` (F-0018).
- [x] R3. Move `"@gobing-ai/ts-db": "catalog:"` from `dependencies` (`packages/app/package.json:47`) to `devDependencies` in `packages/app/package.json` and verify `bun run check-deps`, `bun run lint`, `bun run test-cf`, and affected workspace test suites pass (F-0019, ADR-011).
- [x] R4. Add a regression test in `packages/config/tests/` that walks `packages/config/src/index.ts` and its transitive local imports and fails if any `node:*`, `bun:*`, or `yaml` import enters the `@gobing-ai/spur-config` core graph.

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

The ADR-027 core/loader split of `@gobing-ai/spur-config`, the `@gobing-ai/*` cross-workspace import rule, and ADR-011 were enforced only by convention or by rules that did not cover these shapes. So three convenience shortcuts went in unnoticed:

- **F-0017:** `packages/config/src/index.ts` (former lines 1719-1720) used `export * from './projects'` / `'./slash-commands'`, which pulled `node:os` / `node:path` into the Workers-safe core graph. `config/rules/boundary/config-loading-ownership.yaml` guards loader *usage*, not the core's transitive import shape, and nothing walked that graph. `@gobing-ai/ts-utils` resolved through the hoisted workspace install, so its missing `package.json` declaration never failed.
- **F-0018:** `packages/app/tests/builder/emit-migration-sql.test.ts` deep-imported `packages/domain/src/*` because `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` was not re-exported from `packages/domain/src/index.ts`.
- **F-0019:** `packages/app/package.json` kept `@gobing-ai/ts-db` in runtime `dependencies` after `packages/app/src/` stopped importing it. `check-deps` checks version parity, not dependency classification.

Fix: close each shortcut at its source, and add `packages/config/tests/core-portability.test.ts` so the core-graph invariant (static, bare and dynamic imports) is checked mechanically.

### Solution

Change map for the three package-boundary defects restored by this pass (F-0017, F-0018, F-0019).

| File | Change (what / why) |
| --- | --- |
| `packages/config/src/index.ts:1717` | Removed `export * from './projects'` / `'./slash-commands'`, the two Node-only (`node:os`, `node:path`) modules that leaked into the Workers-safe core (ADR-027). |
| `packages/config/src/loader.ts:52` | Added `export * from './slash-commands';` next to the existing `./projects` re-export, so both Node-only config concerns are reachable only from the `./loader` subpath. |
| `packages/config/package.json:19` | Declared `"@gobing-ai/ts-utils": "catalog:"` — the core env gateway (`getEnvVars`, `getEnvVar`, …) and `config-layers` already import it, so it was a phantom dependency. |
| `packages/config/tests/core-portability.test.ts:1-82` | New R4 regression: walks the static local import graph from `src/index.ts` and fails on any `node:*`, `bun:*` or `yaml` specifier, plus a second assertion that the core no longer re-exports `./projects` / `./slash-commands`. |
| `packages/domain/src/index.ts:56` | Re-exported `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` (already exported by `packages/domain/src/migrations.ts:1314`) so consumers stop reaching into `packages/domain/src/*`. |
| `packages/app/tests/builder/emit-migration-sql.test.ts:16` | Replaced the two `../../../../packages/domain/src/...` deep cross-workspace imports with one `@gobing-ai/spur-domain` import (AGENTS.md / `docs/03_ARCHITECTURE.md:84`). |
| `packages/app/package.json:41,63` | Moved `"@gobing-ai/ts-db": "catalog:"` from `dependencies` to `devDependencies`: `packages/app/src/` imports it nowhere; only tests do, and `packages/domain` is the sole runtime consumer (ADR-011). |
| `packages/app/src/services/project-registry.ts:13-22` + 14 sibling app services | Split mixed `@gobing-ai/spur-config` imports: `projects` / `slash-commands` symbols (`ProjectEntry`, `projectEntrySchema`, `getProjectsFilePath`, `isLocalHost`, `resolveProjectPrefix`, `getSlashCommandsFilePath`, …) now import from `@gobing-ai/spur-config/loader`; core config symbols stay on the core entry. |
| `apps/cli/src/commands/{projects,mcp,agent/shared}.ts`, `apps/server/src/{serve.ts,modules/{a2a,commands,health,integrations}}` | Same split at every runtime caller, so no `apps/*` module resolves a Node-only config symbol through the Workers-safe core. |
| `apps/{server,web}/tests/*.test.ts`, `packages/app/tests/**` (20 files) | Same split at the test surface; required because the symbols are no longer re-exported from the core. |
| `docs/design/configuration-contracts.md:245-246` | Core/loader dependency table now records the `@gobing-ai/ts-utils` core dependency and the `projects` + `slash-commands` exports that live on `./loader`. |

Deliberately unchanged: the `@gobing-ai/ts-utils` env gateway re-exports in the core (`packages/config/src/index.ts:1477-1490`) — Workers-safe and consumed by `apps/server/src/server-config.ts`; no new subpath exports; no split of `projects.ts` / `slash-commands.ts`.

Plan boxes: the `## Plan` is a numbered procedure without checkbox items, so no boxes were flipped; all R1-R4 steps above are complete.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/config/src/index.ts` has no `./projects`/`./slash-commands` re-export (grep 0 hits); `packages/config/src/loader.ts:51-52` re-exports both; `packages/config/package.json:20` declares `@gobing-ai/ts-utils`; `bun run typecheck` exit 0 across domain, cli, server, app, web |
| R2 | MET | `packages/domain/src/index.ts:56` exports `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` (with `CLI_MIGRATIONS` at :49); `packages/app/tests/builder/emit-migration-sql.test.ts:16` imports both from `@gobing-ai/spur-domain`; `bun test tests/builder/emit-migration-sql.test.ts` 5 pass / 0 fail |
| R3 | MET | `packages/app/package.json:61` lists `@gobing-ai/ts-db` under devDependencies only; `packages/app/src/` has no static ts-db import (only string literals in `packages/app/src/builder/compile.ts:155`); `bun run check-deps` OK; `bun run lint` exit 0; `bun run test-cf` exit 0 |
| R4 | MET | `packages/config/tests/core-portability.test.ts:20-27` matches static, bare and dynamic `import()` specifiers; 2 pass; mutation checks on `packages/config/src/index.ts` (each restored): dynamic `import('node:os')` → 1 fail, bare `import 'node:fs'` → 1 fail, `export * from './projects'` → 2 fail |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/config/tests/core-portability.test.ts:59` (packages/config suite 353 pass / 0 fail; mutation proves it fails on a violation); `bun run typecheck` exit 0; `bun run test-cf` exit 0 |
| AC2 | MET | test | `packages/app/tests/builder/emit-migration-sql.test.ts:16`; no `packages/domain/src` import specifier (only a readFile path literal at :44); 5 pass / 0 fail |
| AC3 | MET | command | `packages/app/package.json:61`; `bun run check-deps` OK, `bun run lint` exit 0 (biome --error-on-warnings + typecheck) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Functional traceability**

| Req | Status | Evidence |
| --- | --- | --- |
| R1 — `@gobing-ai/spur-config` core has zero `node:*`/`bun:*`/`yaml` imports, `./projects` + `./slash-commands` live on `./loader`, `@gobing-ai/ts-utils` declared | MET | `packages/config/src/index.ts:1717` (both re-exports removed), `packages/config/src/loader.ts:52-53` (both re-exported), `packages/config/package.json:19` (`@gobing-ai/ts-utils`: `catalog:`); independent repro `grep -E "node:\|bun:\|yaml"` over the core graph = 0 hits; `bun run --filter … typecheck` green for cli, server, web, app, config, domain, contracts |
| R2 — `HISTORY_DIMENSION_MARTS_SCHEMA_SQL` exported from `@gobing-ai/spur-domain`; `emit-migration-sql.test.ts` free of deep cross-workspace relative imports | MET | `packages/domain/src/index.ts:56` (re-export, backed by `packages/domain/src/migrations.ts:1314`), `packages/app/tests/builder/emit-migration-sql.test.ts:16` (single `@gobing-ai/spur-domain` import); `bun test tests/builder/emit-migration-sql.test.ts` 5 pass / 0 fail |
| R3 — `@gobing-ai/ts-db` reclassified as a `packages/app` devDependency; checks green | MET | `packages/app/package.json:41` (removed from `dependencies`), `packages/app/package.json:61` (`devDependencies`); `bun run check-deps` → "check-deps OK"; `grep -rn "@gobing-ai/ts-db" packages/app/src/` returns only string literals in `packages/app/src/builder/compile.ts:13,155,160` and a comment in `check-deps.ts:157` — no static runtime import |
| R4 — regression test fails when a `node:*`/`bun:*`/`yaml` import enters the core graph | MET | `packages/config/tests/core-portability.test.ts:59-77` (recursive static-specifier walk from `src/index.ts`); test passes 2/2 |

**AC verification**

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — core has zero Node/Bun/yaml imports and declares `@gobing-ai/ts-utils`; callers compile | MET | test | `packages/config/tests/core-portability.test.ts` (2 pass); `bun run --filter @gobing-ai/spur-config typecheck` green |
| AC2 — `emit-migration-sql.test.ts` imports from `@gobing-ai/spur-domain`, zero relative `packages/domain/src/` imports, tests pass | MET | test | `packages/app/tests/builder/emit-migration-sql.test.ts:16`; 5 pass / 0 fail |
| AC3 — `@gobing-ai/ts-db` is a devDependency and check-deps, lint, typecheck, workspace tests stay green | MET | command | `bun run check-deps` OK; `bunx biome check` clean on changed files; `bun run --filter @gobing-ai/spur-domain test` 1528 pass / 0 fail; `packages/app` targeted suites 79 pass / 0 fail |

**SECUA**

- **Security** — no new surface, no input boundary touched; the moved modules were already on the Node path. Net effect is a *smaller* Workers-safe graph, so a miniflare-only crash class is removed rather than relocated.
- **Error handling / resilience** — unchanged: the moved `projects` / `slash-commands` modules keep their own schemas and env-override handling; nothing was rewritten inside them.
- **Correctness** — the split is compiler-verified, not hand-audited: every mixed import was reshaped until `tsc --noEmit` reported zero errors in all seven affected workspaces, and the new portability test pins the invariant mechanically.
- **Usability / Accessibility** — n/a (library-internal exports).

**Architecture**

- Deepens the ADR-027 seam instead of widening it: the core/loader boundary was a documented convention until now and is enforced by `packages/config/tests/core-portability.test.ts`, so a future convenience re-export fails a test rather than a miniflare run.
- `packages/domain` remains the sole runtime `@gobing-ai/ts-db` consumer (ADR-011); `packages/app` keeps it only for its test surface, which is what the devDependency expresses.
- No new subpath export, no duplicated schema, no module split of `projects.ts` / `slash-commands.ts` — the smallest change that restores all three invariants.

**Findings**

- **P4** `packages/app/src/builder/compile.ts:155,160` rewrites dynamic-import specifiers to the literal `'@gobing-ai/ts-db'`. With the package now a devDependency here, that resolution rides `apps/cli` / `packages/domain` (both declare it) — correct today, recorded so a future dependency prune checks the bundler path.
- **P4** `docs/design/configuration-contracts.md:245-246` loader row grew; kept as one line rather than reflowing the table.

**Residual risk**

- Moving symbols off the core entry is a compile-time break for any consumer not in this repo. `@gobing-ai/spur-config` is `"private": true`, so that surface has no external consumers; in-repo callers were migrated exhaustively (`grep` for the symbol set across `apps`, `packages`, `plugins`, `scripts` returns zero core-entry imports).
- Corpus/kanban writes still land in the execution worktree until the FF-merge (expected `--worktree` behavior).

**Disposition:** PASS — all four requirements and all three ACs verified with reproducible evidence; no open P1-P3 finding.

### References

- ADR-011 (`docs/00_ADR.md:108`) — `packages/domain` is the sole `@gobing-ai/ts-db` consumer.
- ADR-027 (`docs/00_ADR.md:227`) — `@gobing-ai/spur-config` core/loader split for Cloudflare Workers portability.
- `docs/03_ARCHITECTURE.md:55,61-63,84,90-94,166-167` — package dependency and Worker-graph invariants.
- `docs/design/configuration-contracts.md:245` — `@gobing-ai/spur-config` core vs `./loader` contract.
- Source anchors: `packages/config/src/{index,loader,projects,slash-commands}.ts`, `packages/config/package.json`, `packages/domain/src/index.ts`, `packages/app/tests/builder/emit-migration-sql.test.ts:16-17`, `packages/app/package.json:47`.
- Concurrency check (2026-12-01): `git worktree list` = main only; `spur task list --status wip --json` = `[]`; uncommitted doc/comment fixes from preceding conflict-audit triage do not overlap 1506 targets.

### History

- 2026-12-01T17:03:27.723Z todo → wip (system)
- 2026-12-01T17:08:01.072Z wip → testing (system)
- 2026-12-01T17:08:03.449Z testing → done (system)

