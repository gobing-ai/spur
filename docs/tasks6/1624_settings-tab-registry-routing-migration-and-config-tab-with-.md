---
schema_version: 1
name: Settings tab registry, routing migration and Config tab with effective values
status: done
template: feature-impl
created_at: 2026-12-19T01:04:14.091Z
updated_at: "2026-12-19T02:44:45.966Z"
feature_id: A86
priority: P1
tags:
  - board
  - settings

estimate_hours: 6
done_forced: "false"
done_reason: unforced close
---

## 1624. Settings tab registry, routing migration and Config tab with effective values

### Background

Implements: R1 — Settings shows six tabs in a fixed order from one registry; R2 — Tab ids are addressable and the general id now opens the new General tab; R3 — Config tab shows the layered config files formerly under General; R4 — Config tab lists effective values with the winning layer; R14 — New Settings endpoints are typed contracts served from shared collectors; R17 — Settings refactor work is planned before implementation.

Design: `docs/design/board-settings-tabview.md`. Visual reference: `docs/prototypes/settings-refactor/index.html` (Workflows tab keeps the production view).

Foundation task: lands the tab registry, `contract.settings` and the `apps/server/src/modules/settings` mount that 1625–1627 extend. Runs first.

**Refine corrections (2026-12-18)**
- "contract-drift check green" → no such gate exists in root `package.json` scripts → replaced by a server test that reads `/openapi.json` and asserts the new path (pattern: `apps/server/tests/board-modules.test.ts:196`).
- Effective-values provenance as all-new code → `mergeSpurConfigLayers` already merges project over global (`packages/config/src/loader.ts:508`) and env overrides apply only to `server.*` keys in `buildConfigFromEnv` (`packages/config/src/index.ts:1842`) → collector reuses both instead of re-implementing merge.
- "in-repo links to settings/general" → only `apps/web/tests/modules/settings/useSettingsTab.test.ts:27` references it and `RETIRED_ROUTES` (`apps/web/src/router.tsx:17`) has no settings entry → no route-table change needed.

### Requirements

- [x] R1. `SETTINGS_TABS` (`apps/web/src/modules/settings/tabs.tsx:17`) lists `general, status, config, decisions, agents, workflows` in that order; `DEFAULT_SETTINGS_TAB` stays `'general'`; `SettingsTabId` union widened accordingly.
- [x] R2. Today's `GeneralView.tsx` is renamed `ConfigView.tsx` (component `ConfigView`) and registered as `config`; `general`, `status`, `decisions` register minimal placeholder views (one empty-state line naming the owning task) that 1625–1627 replace.
- [x] R3. `/board/settings/general` → General, `/board/settings/config` → Config, `/board/settings/<unknown>` → General, via the existing `useSettingsTab` path-segment fallback.
- [x] R4. `packages/contracts/src/settings.ts` exports `settingsContract` with procedure `effectiveConfig` (`GET /project/settings/config/effective`) and its DTOs; mounted as `contract.settings` in `packages/contracts/src/index.ts:29`; types re-exported.
- [x] R5. `apps/server/src/modules/settings/index.ts` exports `createSettingsHandlers(ctx?: ServerContext)` built on `implement(contract)`; mounted as `settings` in `createRouter` (`apps/server/src/router.ts:34`). With no context it returns `{ rows: [] }`.
- [x] R6. `packages/app/src/settings/effective-config.ts` exports `collectEffectiveConfig(cwd, env)` returning `{ rows: EffectiveRow[] }` sorted by key, each row's `layer` in `default|global|project|env`.
- [x] R7. ConfigView keeps the global/project file switch unchanged and adds an "Effective values" table (key, value, layer badge, env var name when layer is env) from `api.settings.effectiveConfig` (`apps/web/src/lib/rpc-client.ts:67`).
- [x] R8. `DESIGN.md` § Append-only tabs (line 541) gains one line recording the A86 exception.
- Out of scope: General/Status/Decisions content (1625–1627); redaction (1625 wraps this endpoint too); changing `/api/project/configs` handler ownership (follow-up R).

### Acceptance Criteria

- [x] AC1 — Settings shows six tabs in a fixed order from one registry (req: R1; R2)
- [x] AC2 — Tab ids are addressable and the general id now opens the new General tab (req: R3; R8)
- [x] AC3 — Config tab shows the layered config files formerly under General (req: R2)
- [x] AC4 — Config tab lists effective values with the winning layer (req: R6; R7)
- [x] AC5 — New Settings endpoints are typed contracts served from shared collectors (req: R4; R5)
- [x] AC6 — Settings refactor work is planned before implementation (req: R1)

Test layers: AC1/AC2 → `apps/web/tests/modules/settings/{tabs,useSettingsTab}.test.ts`; AC4 → `packages/app/tests/settings/effective-config.test.ts`; AC5 → `apps/server/tests/modules/settings/handlers.test.ts`; AC3 → moved ConfigView plus the 1628 E2E.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T01:12:36.116Z

- **Closed (operator, 2026-12-18):** Workflows tab keeps the production Mermaid + highlighted-YAML view; Agents unchanged.
- **Closed (operator, design-approval):** `general` id now opens the new General tab; old config view moves to `config`; DESIGN.md append-only exception recorded.
- **Closed (operator, idea-eval):** no new public `status` verbs (follow-up feature O owns them); health-module handler migration is follow-up feature R.
- **Closed (refine):** env provenance applies only to keys `buildConfigFromEnv` maps; other `SPUR_*` vars are not config keys and appear in 1625's env table instead.

### Design

**WHAT / WHERE**
- Web: `apps/web/src/modules/settings/{tabs.tsx, ConfigView.tsx (renamed from GeneralView.tsx)}`; placeholders inline in `tabs.tsx`.
- Contracts: `packages/contracts/src/settings.ts` → `settingsContract = { effectiveConfig }`; later tasks append `general`, `status`, `decisions`, `decisionReliability` to the same object.
- Server: `apps/server/src/modules/settings/index.ts` → `createSettingsHandlers(ctx)`; router key `settings`.
- App: `packages/app/src/settings/effective-config.ts`, exported from `packages/app/src/index.ts`.

**Frozen names**
```ts
export const effectiveRowSchema = z.object({ key: z.string(), value: z.string(), layer: z.enum(['default', 'global', 'project', 'env']), envVar: z.string().optional() });
export const effectiveConfigResponseSchema = z.object({ rows: z.array(effectiveRowSchema) });
export async function collectEffectiveConfig(cwd: string, env: Record<string, string | undefined>): Promise<{ rows: EffectiveRow[] }>;
```

**Layer attribution algorithm**
1. `resolveConfigLayers(cwd)` (`packages/config/src/config-layers.ts:62`) → parse each existing file as raw YAML.
2. Flatten leaves of schema defaults, global raw, project raw; merged view via `mergeSpurConfigLayers` (`packages/config/src/loader.ts:508`).
3. Per merged leaf: `env` if an env var maps to that key and is set (mapping = the `server.*` keys read in `buildConfigFromEnv`, `packages/config/src/index.ts:1842`); else `project` if present in project raw; else `global` if in global raw; else `default`.
4. Scalars as-is; arrays/objects as compact JSON; keyed arrays flatten as `path[<identity>].leaf`.

**WHY**: reusing the loader's merge means provenance cannot disagree with the real config.

**Anti-patterns**: do not re-implement YAML merge; do not change GeneralView's `/api/project/configs` fetch (moved verbatim); do not persist the active tab; do not touch Agents/Workflows views.

**Handoff**: 1625/1626/1627 append procedures to `settingsContract` and handlers to `createSettingsHandlers`, and replace their placeholder views. 1625 wraps this endpoint's output with `redactSettingsPayload`.

### Plan

1. Tests first (fail before code):
   - `apps/web/tests/modules/settings/tabs.test.ts`: order `['general','status','config','decisions','agents','workflows']`.
   - `apps/web/tests/modules/settings/useSettingsTab.test.ts`: `general`, `config`, unknown → general.
   - `packages/app/tests/settings/effective-config.test.ts`: key only in global → global; in both → project; `SPUR_GATEWAY_PORT` set → env with `envVar`; untouched → default.
   - `apps/server/tests/modules/settings/handlers.test.ts`: `/openapi.json` lists `/project/settings/config/effective`; no-ctx returns `{ rows: [] }`.
2. Contracts `settings.ts` + index mount.
3. `collectEffectiveConfig`.
4. Server module + router mount.
5. Web: rename to ConfigView, registry, placeholders, effective table.
6. DESIGN.md exception line.
7. `bun run spur-check`.

### Solution

| Change site | What/why |
| --- | --- |
| `packages/contracts/src/settings.ts:22` | `settingsContract.effectiveConfig` — GET `/project/settings/config/effective`, `EffectiveRow` DTOs |
| `packages/contracts/src/index.ts:54` | Mount `contract.settings`; re-export settings DTOs at line 83 |
| `packages/app/src/settings/effective-config.ts:76` | `collectEffectiveConfig` — loader merge + per-key layer attribution (default/global/project/env) |
| `packages/app/src/index.ts:494` | Export the collector from the app barrel |
| `apps/server/src/modules/settings/index.ts:10` | `createSettingsHandlers(ctx)` over `implement(contract)`; no ctx → `{ rows: [] }` |
| `apps/server/src/router.ts:63` | Mount `settings` handlers in `createRouter` |
| `apps/web/src/modules/settings/tabs.tsx:32` | Six-tab registry General/Status/Config/Decisions/Agents/Workflows; placeholders for 1625–1627 |
| `apps/web/src/modules/settings/ConfigView.tsx:218` | Former GeneralView renamed ConfigView, adds Effective values table with layer badge |
| `apps/web/src/modules/settings/index.tsx:5` | Barrel export `ConfigView` replaces `GeneralView` |
| `DESIGN.md:550` | Recorded the A86 append-only-tabs exception |
| `apps/server/tests/modules/settings/handlers.test.ts:1` | OpenAPI path, no-ctx rows, `/api` effective values route |
| `packages/app/tests/settings/effective-config.test.ts:1` | Layer attribution, flattening, env override |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts (PASS) |
| R2 | MET | apps/web/src/modules/settings/tabs.tsx:32, apps/web/src/modules/settings/ConfigView.tsx:24 |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts (PASS) |
| R4 | MET | packages/contracts/src/settings.ts:22, packages/contracts/src/index.ts:54 |
| R5 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/handlers.test.ts tests/router.test.ts (PASS) |
| R6 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings/effective-config.test.ts (PASS) |
| R7 | MET | apps/web/src/modules/settings/ConfigView.tsx:218 |
| R8 | MET | DESIGN.md:550 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts (PASS) |
| AC4 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings/effective-config.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts (PASS) |
| AC5 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/handlers.test.ts tests/router.test.ts (PASS) |
| AC6 | MET | command | bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/web/src/modules/settings/ConfigView.tsx:141` | Error-banner Retry reloads config files only, not the effective-values section | Reload both on retry when the effective fetch error matters (follow-up polish) |
| P4 | `packages/app/src/settings/effective-config.ts:17` | `ENV_OVERRIDES` mirrors the `buildConfigFromEnv` key mapping locally | 1625 extends the SPUR_ENV registry; fold the reverse map there when the registry gains `configKey` |

No P1–P3 findings. Verdict PASS; typed cert `.spur/run/f2729cf1-1611-4815-a80a-b1b9e160ec06-review-cert.json`.

### References

- Feature: A86

### History

- 2026-12-19T02:42:19.497Z todo → wip (system)
- 2026-12-19T02:44:44.834Z wip → testing (system)
- 2026-12-19T02:44:45.962Z testing → done (system)

