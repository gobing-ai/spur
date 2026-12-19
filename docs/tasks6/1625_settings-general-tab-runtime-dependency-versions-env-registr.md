---
schema_version: 1
name: "Settings General tab: runtime, dependency versions, env registry and boundary redaction"
status: todo
template: feature-impl
created_at: 2026-12-19T01:04:14.094Z
updated_at: "2026-12-19T01:13:07.363Z"
feature_id: A86
priority: P1
tags:
  - board
  - settings

dependencies: ["1624"]
estimate_hours: 8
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

- [ ] R1. `packages/config/src/env-registry.ts` exports `SPUR_ENV_REGISTRY: readonly SpurEnvEntry[]`; `SPUR_ENV_VARS` keeps its exact keys/values and every value appears in the registry.
- [ ] R2. Guard test: every env read of a `SPUR_*` name in non-test `apps/*/src` and `packages/*/src` is registered; `SPUR_TEST_*` excluded.
- [ ] R3. `packages/app/src/settings/general-info.ts` exports `collectGeneralInfo(ctx)` returning `{ runtime, dependencies, envVars }`.
- [ ] R4. Dependency probe: `git`, `bun` required; `rg`, `sg`, `zg`, `superskill` optional (lists at `packages/app/src/services/self-status.ts:110-111`); each runs `<tool> --version` via `runBoundedChild` with 2000 ms per tool, all in parallel, 5000 ms overall; first semver parsed; `state` = missing (not on PATH) | unavailable (timeout/unparseable) | outdated (below minimum) | ready.
- [ ] R5. Env vars: secret entries return `value: null` plus `length`; non-secret return `value`; `set` reflects presence; `origin` is `process` (no shell-file inference).
- [ ] R6. `settings.general` endpoint (`GET /project/settings/general`); the server caches the dependency part for 60 s per process.
- [ ] R7. `apps/server/src/modules/settings/redact.ts` exports `redactSettingsPayload`; applied to every settings response (including 1624's effectiveConfig) and to file `content` returned by `/api/project/configs` (`apps/server/src/modules/health/index.ts:656`).
- [ ] R8. GeneralView replaces the placeholder: runtime grid; dependency table (name, role, version, minimum, state badge, copy-fix button); env table grouped by category with name filter, show-unset toggle (default off), `internal` collapsed, secret badge `set · N chars`.
- Out of scope: editing env or config; detecting which shell file set a var; probing tools inside `spur self status`.

### Acceptance Criteria

- [ ] AC1 — General tab shows runtime information (req: R3; R8)
- [ ] AC2 — General tab shows external dependencies with version, status and fix hint (req: R4; R6; R8)
- [ ] AC3 — General tab lists Spur env vars from one registry (req: R1; R2; R5; R8)
- [ ] AC4 — Secret values never leave the server (req: R5; R7)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A86

### History
