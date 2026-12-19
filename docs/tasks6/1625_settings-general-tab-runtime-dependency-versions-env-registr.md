---
schema_version: 1
name: "Settings General tab: runtime, dependency versions, env registry and boundary redaction"
status: done
template: feature-impl
created_at: 2026-12-19T01:04:14.094Z
updated_at: "2026-12-19T02:52:25.563Z"
feature_id: A86
priority: P1
tags:
  - board
  - settings

dependencies: ["1624"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1625. Settings General tab: runtime, dependency versions, env registry and boundary redaction

### Background

Implements: R5 — General tab shows runtime information; R6 — General tab shows external dependencies with version, status and fix hint; R7 — General tab lists Spur env vars from one registry; R8 — Secret values never leave the server.

Design: `docs/design/board-settings-tabview.md`. Visual reference: `docs/prototypes/settings-refactor/index.html` (Workflows tab keeps the production view).

Depends on 1624 (settings contract, server module, placeholder General view).

**Refine corrections (2026-12-18)**
- Guard "fails when product code reads an unregistered `SPUR_*` name" → product code holds ~60 `SPUR_*` identifiers, many of them constants (`SPUR_SCHEMAS`, `SPUR_OP_*`) or spur-to-child process vars (`SPUR_RUN_ID`, `SPUR_ROLE`, `SPUR_ASYNC_WORKER`) → guard narrowed to env reads (`process.env.X`, `Bun.env.X`, `env['X']`, `env.X`); registry gains `category: 'internal'` for child-process vars, collapsed in the UI.
- `SPUR_ENV_VARS` (`packages/config/src/index.ts:14`) also maps non-`SPUR_` names (`NODE_ENV`, `PORT`, `HOST`, `PUBLIC_API_URL`, `DATABASE_URL`) → registry includes them.
- Inline config secrets → `redactAndBound` already applies `SECRET_PATTERN` for `token|secret|password|api_key: value` forms (`packages/app/src/observability/agent-execution.ts:7`, `:449`) → reuse, no new pattern.
- Bounded `--version` probe → reuse `runBoundedChild` (`packages/app/src/services/bounded-child-run.ts:94`), which owns timeout and process-tree kill; no new spawn helper.

### Requirements

- [x] R1. `packages/config/src/env-registry.ts` exports `SPUR_ENV_REGISTRY: readonly SpurEnvEntry[]`; `SPUR_ENV_VARS` keeps its exact keys/values and every value appears in the registry.
- [x] R2. Guard test: every env read of a `SPUR_*` name in non-test `apps/*/src` and `packages/*/src` is registered; `SPUR_TEST_*` excluded.
- [x] R3. `packages/app/src/settings/general-info.ts` exports `collectGeneralInfo(ctx)` returning `{ runtime, dependencies, envVars }`.
- [x] R4. Dependency probe: `git`, `bun` required; `rg`, `sg`, `zg`, `superskill` optional (lists at `packages/app/src/services/self-status.ts:110-111`); each runs `<tool> --version` via `runBoundedChild` with 2000 ms per tool, all in parallel, 5000 ms overall; first semver parsed; `state` = missing (not on PATH) | unavailable (timeout/unparseable) | outdated (below minimum) | ready.
- [x] R5. Env vars: secret entries return `value: null` plus `length`; non-secret return `value`; `set` reflects presence; `origin` is `process` (no shell-file inference).
- [x] R6. `settings.general` endpoint (`GET /project/settings/general`); the server caches the dependency part for 60 s per process.
- [x] R7. `apps/server/src/modules/settings/redact.ts` exports `redactSettingsPayload`; applied to every settings response (including 1624's effectiveConfig) and to file `content` returned by `/api/project/configs` (`apps/server/src/modules/health/index.ts:656`).
- [x] R8. GeneralView replaces the placeholder: runtime grid; dependency table (name, role, version, minimum, state badge, copy-fix button); env table grouped by category with name filter, show-unset toggle (default off), `internal` collapsed, secret badge `set · N chars`.
- Out of scope: editing env or config; detecting which shell file set a var; probing tools inside `spur self status`.

### Acceptance Criteria

- [x] AC1 — General tab shows runtime information (req: R3; R8)
- [x] AC2 — General tab shows external dependencies with version, status and fix hint (req: R4; R6; R8)
- [x] AC3 — General tab lists Spur env vars from one registry (req: R1; R2; R5; R8)
- [x] AC4 — Secret values never leave the server (req: R5; R7)

Test layers: AC2 → `packages/app/tests/settings/general-info.test.ts` (injected probe, real deadline); AC3 → `packages/config/tests/env-registry.test.ts`; AC4 → `apps/server/tests/modules/settings/redact.test.ts` against the real Hono app (redaction not mocked) and the 1628 E2E.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T01:12:42.167Z

- **Closed (operator, 2026-12-18):** Workflows tab keeps the production Mermaid + highlighted-YAML view; Agents unchanged.
- **Closed (operator, design-approval):** `general` id now opens the new General tab; old config view moves to `config`; DESIGN.md append-only exception recorded.
- **Closed (operator, idea-eval):** no new public `status` verbs (follow-up feature O owns them); health-module handler migration is follow-up feature R.
- **Closed (refine):** child-process vars are registered as `internal` and collapsed in the UI rather than excluded from the guard.

### Design

**Frozen names**
```ts
// packages/config/src/env-registry.ts
export type SpurEnvCategory = 'server' | 'gateway' | 'a2a' | 'mcp' | 'config' | 'quality' | 'telemetry' | 'internal';
export interface SpurEnvEntry { key: string; name: string; category: SpurEnvCategory; purpose: string; default?: string; secret: boolean; configKey?: string }
export const SPUR_ENV_REGISTRY: readonly SpurEnvEntry[];
// packages/app/src/settings/general-info.ts
export async function collectGeneralInfo(ctx: { cwd: string; env: Record<string, string | undefined>; probe?: ToolVersionProbe }): Promise<GeneralInfo>;
export async function probeToolVersions(tools: readonly ToolSpec[], opts: { perToolMs: number; totalMs: number }): Promise<Dependency[]>;
// apps/server/src/modules/settings/redact.ts
export function redactSettingsPayload<T>(payload: T, secrets: readonly string[]): T; // deep-walks strings through redactAndBound(s, secrets, Number.POSITIVE_INFINITY)
```
Contract DTOs per design §3.2 (`Dependency`, `EnvVar`, `generalResponseSchema`) appended to `packages/contracts/src/settings.ts`.

**Secret rule**: `secret = entry.secret || /(?:secret|token|password|api[_-]?key|credential)/i.test(name)`, the same key test as `configuredSecretValues` (`packages/app/src/observability/agent-execution.ts:433`). Secrets passed to `redactSettingsPayload` = `configuredSecretValues(process.env)` plus values of registry secrets.

**Runtime fields**: Spur version, install mode and runtime from the self `installation` section; Board/server port from the `gateway` section; project root and `.spur/spur.db` size via `stat`.

**Minimums**: colocated constant in `general-info.ts` (git ≥ 2.40; bun from root `package.json` engines/packageManager; optional tools have no minimum unless documented).

**Anti-patterns**: never send a secret value and mask it in the browser; no new spawn helper; no tool execution inside `collectSelfStatus`; do not rename `SPUR_ENV_VARS` keys.

**Handoff**: 1626 reuses `redactSettingsPayload` for the status endpoint; 1628 seeds a fake secret and asserts it never reaches the browser.

### Plan

1. Tests first:
   - `packages/config/tests/env-registry.test.ts`: registry covers every `SPUR_ENV_VARS` value; source scan of env reads finds no unregistered `SPUR_*`.
   - `packages/app/tests/settings/general-info.test.ts`: injected probe that never resolves → `unavailable` within the deadline; version below minimum → `outdated`; secret env → `value: null` with `length`.
   - `apps/server/tests/modules/settings/redact.test.ts`: env secret and YAML `api_key: abc123xyz` absent from `/project/settings/general`, `/project/settings/config/effective` and `/api/project/configs` bodies.
2. Registry + guard (register every currently read name; child-process ones as `internal`).
3. `probeToolVersions` on `runBoundedChild`; `collectGeneralInfo`.
4. Contract DTOs, endpoint, 60 s cache, `redactSettingsPayload` wiring (settings module + health configsHandler).
5. GeneralView.
6. `bun run spur-check`.

### Solution

| Change site | What/why |
| --- | --- |
| `packages/config/src/env-registry.ts:23` | `SPUR_ENV_REGISTRY` — name, category, purpose, default, secret flag for every env var product code reads |
| `packages/config/src/index.ts:30` | Re-export the registry from the config barrel |
| `packages/contracts/src/settings.ts:80` | `settings.general` GET `/project/settings/general` plus Dependency/EnvVar/general DTOs |
| `packages/app/src/settings/general-info.ts:213` | `collectGeneralInfo(ctx)` — runtime grid fields, dependency rows, env var rows |
| `packages/app/src/settings/general-info.ts:137` | `probeToolVersions` — parallel bounded `<tool> --version` probe (2 s/tool, 5 s total) via `runBoundedChild` |
| `packages/app/src/settings/general-info.ts:176` | `collectEnvVars` — registry rows; secrets carry `value: null` + `length` only |
| `packages/app/src/services/self-status.ts:110` | Export `REQUIRED_TOOLS` / `OPTIONAL_TOOLS` as the one tool list |
| `apps/server/src/modules/settings/redact.ts:53` | `redactSettingsPayload` + `settingsSecrets` + `inlineSecretValues` boundary redaction |
| `apps/server/src/modules/settings/index.ts:32` | `general` handler with 60 s dependency-probe cache; both handlers redact their payload |
| `apps/server/src/modules/health/index.ts:661` | `/api/project/configs` content passes the same redaction boundary |
| `apps/web/src/modules/settings/GeneralView.tsx:83` | General tab: runtime grid, dependency table with copy-fix, env table grouped/filterable/collapsible |
| `apps/web/src/modules/settings/tabs.tsx:33` | `general` registers the real GeneralView |
| `apps/web/src/modules/settings/index.tsx:6` | Barrel export GeneralView |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/env-registry.test.ts (PASS) |
| R2 | MET | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/env-registry.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts (PASS) |
| R5 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts (PASS) |
| R6 | MET | apps/server/src/modules/settings/index.ts:32, packages/contracts/src/settings.ts:80 |
| R7 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/router.test.ts (PASS) |
| R8 | MET | apps/web/src/modules/settings/GeneralView.tsx:83, apps/web/src/modules/settings/tabs.tsx:33 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts (PASS) |
| AC3 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/env-registry.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts (PASS) |
| AC4 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/router.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/web/src/modules/settings/GeneralView.tsx:83` | No component-level unit test for the General view; behaviour is covered by the collector tests and the 1628 browser E2E | Keep the 1628 E2E as the view proof |
| P4 | `packages/app/src/settings/general-info.ts:41` | `bunMinimum` silently drops the minimum when the project has no `packageManager` pin | Acceptable: no documented minimum for bun without a pin |

No P1–P3 findings. Verdict PASS; typed cert `.spur/run/56a1dfc3-1978-42e3-9903-738b5f4f3372-review-cert.json`.

### References

- Feature: A86

### History

- 2026-12-19T02:51:46.415Z todo → wip (system)
- 2026-12-19T02:52:24.506Z wip → testing (system)
- 2026-12-19T02:52:25.558Z testing → done (system)

