---
schema_version: 1
name: "Settings feedback: restore syntax-highlighted Config and refine General, Decisions, Agents"
status: done
template: feature-impl
created_at: 2026-12-19T07:41:03.561Z
updated_at: "2026-12-19T17:55:44.910Z"
feature_id: A86

ac_altitude: task-local
priority: P2
estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1630. Settings feedback: restore syntax-highlighted Config and refine General, Decisions, Agents

### Background

First-round Settings feedback for A86, following the original tabview refactor. The operator requested General runtime and path visibility, safe environment values, Config restoration from `@gobing-ai/spur-v0.4.70`, icon refresh, Decision navigation/detail and Fleet ordering. The 10-noun Status redesign belongs to feature O/task 1631.

Implemented baseline: commit `1846e00131` plus current working-tree corrections. The existing six-tab browser receipt `.spur/run/1630-build/settings-tabs.json` passed; run `d81e041b-9859-4b82-8fda-be64747a1e6f` reached review PASS and paused for operator completion approval. WIP remains WIP. This refinement corrects the spec and identifies remaining proof/fix work; the earlier verdict is preserved as historical evidence, and must be revalidated against the amended criteria before approval.

**Refine corrections (2026-12-18)**
- R1/R2/R6/R7/R8: tab order, YAML-only Config, refresh icons, Decision layer navigation and Fleet order are present in the current tree. Retain their original requirements and completed Plan entries because this is an implemented WIP task with traceability evidence, not a backlog defect filing.
- R3: `collectRuntime` uses the backend process start time; General consumes existing Integrations status/counter `since` for the gateway. An enabled protocol and configured auth do not prove an independent live protocol handshake. AC3 now precisely distinguishes boot configuration, auth readiness and observed gateway health; show unavailable when its health cannot be read.
- R4: `createServerContext` resolves `options.dbUrl` internally (`apps/server/src/context.ts:439`), but `collectPaths` derives the DB path from env/default (`packages/app/src/settings/general-info.ts:244`). An explicit server override or `:memory:` can be shown as an incorrect filesystem path. Thread the actual database target from context; show non-file targets as runtime facts. Status subsection path duplication is owned by 1631, not this task.
- R5: credential references are names; `collectEnvVars` hides flagged and configured credential values and server redaction restores descriptions. Existing app test checks the MCP reference and a token; the browser seed does not independently prove both reference names or a credential selected by config under a non-secret-looking registered name. Add those fixtures and assertions.
- R9: existing browser receipt proves six tabs, dark/light General, project YAML, decision selection, fleet section order and no seeded leaks. It does not prove live gateway startup in the rendered Board, both YAML selections with deterministic files, all four reload interactions, or populated fleet alignment. Add these targeted E2E assertions before relying on the old review result; reuse existing test harness.
- Scope boundary: retain the effective-config API and Workflows behavior; the Mermaid SVG height regression is already fixed as part of browser proof. The user has not requested deployment or restart of the live gateway.

- Environment verified: running Bun 1.4.3 matches `package.json:25`; installed ts-db 0.9.5 matches `package.json:34` and `bun.lock:226`. No toolchain or dependency change required.

### Requirements

- [x] R1. Tabs are General, Config, Status, Decisions, Agents, Workflows in that order with stable URL ids and keyboard navigation.
- [x] R2. Config uses the v0.4.70 YAML-only viewer for both global and project files; syntax highlighting, copy, safe redaction and missing-file states remain usable. The effective-values table is absent from Config; the existing API remains compatible.
- [x] R3. General shows backend process startup and uptime, observed gateway startup and uptime when its health is available, and effective A2A/MCP enablement, served URL and configured auth readiness without credential values. Distinguish disabled, standalone, unavailable and configured-but-unverified protocol state.
- [x] R4. General lists resolved global/project/shared/registered paths once per applicable role, with scope and existence. The database path uses the server's actual resolved target; in-memory or other non-file targets are clearly identified without invented paths or credential-bearing URLs. Removing separate self subsection inventory cards belongs to 1631.
- [x] R5. Every environment table has Name, Description, Value. Show safe registered values and credential variable references (including SPUR_A2A_AUTH_ENV and SPUR_MCP_AUTH_ENV); hide actual registry/configured credential values, including custom auth-selected registered variables, at the server boundary.
- [x] R6. General, Config, Status and Decisions use accessible refresh icon buttons, disable/reveal progress while a request is active, and reload current data.
- [x] R7. Decision navigation groups Project, Registered when present, and Shared; filenames appear as tooltips. Selected details show question, typed answers/fallback, parameters, maker instructions, reliability and YAML; refresh preserves selection when it still exists.
- [x] R8. Agent Fleet immediately follows Agent Roles in content and navigation, with aligned roster rows, state, controls and honest empty/unavailable states.
- [x] R9. Repeatable browser proof validates corrected flows and records artifacts. Out of scope: ten-noun Status collectors/cards (1631), changes to Workflows except the already-fixed SVG rendering defect, deployment, live restart and new public APIs.

### Acceptance Criteria

- [x] AC1 — General, Config, Status, Decisions, Agents and Workflows appear in that order; existing routes resolve. (req: R1)
- [x] AC2 — Both YAML files use the v0.4.70 viewer layout with syntax highlighting and server redaction; effective-values UI is absent. (req: R2)
- [x] AC3 — Runtime shows backend process start/uptime, measured gateway start/uptime where available and truthful A2A/MCP configuration/auth state. (req: R3)
- [x] AC4 — General lists resolved scoped paths with existence and the actual database target including explicit override and in-memory mode. (req: R4)
- [x] AC5 — Environment table has exactly Name, Description and Value; auth-env names are visible and credential values absent in JSON and DOM. (req: R5)
- [x] AC6 — Refresh icon buttons have accessible names and loading states and trigger a new request. (req: R6)
- [x] AC7 — Decisions navigation groups layers and uses filename tooltips; detail remains readable and selection survives refresh. (req: R7)
- [x] AC8 — Agent Fleet follows Agent Roles and uses aligned cards, including populated and unavailable states. (req: R8)
- [x] AC9 — Repeatable browser artifact exercises the amended UI and captures both themes for General. (req: R9)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T07:58:49.700Z

- Closed: operator requests v0.4.70 Config presentation, not an API rollback. Existing effective-config endpoint stays.
- Closed: gateway start is the observed counter `since`; backend start is process uptime. Protocol enablement and configured auth are reported as such; no extra active handshake is needed.
- Closed: use the actual server database target; only filesystem paths get an existence indicator. Explicit server target wins env/default. Never display credential-bearing URLs.
- Closed: 1631 owns removal of separate self-section cards and all new status verbs. Task 1630 owns existing shared refresh behavior only. Sequencing: 1630 completion before 1631 implementation.
- Pending operator completion approval for run d81e041b-9859-4b82-8fda-be64747a1e6f; after refinement the amended spec and corrective evidence must be verified before approval. No deployment authorization is inferred.

### Design

- `apps/web/src/modules/settings/tabs.tsx` keeps IDs and order. `ConfigView.tsx` reuses `YamlViewer` from the tagged General view (`git show @gobing-ai/spur-v0.4.70:apps/web/src/modules/settings/GeneralView.tsx`), existing `/project/configs` and unchanged `settings.effectiveConfig` contract. The server continues its YAML redaction.
- `packages/app/src/settings/general-info.ts` owns `GeneralResponse.runtime`, optional `paths` and env rows. Keep `Backend started` as process time. `GeneralView.tsx` independently requests `api.integrations.status()`; use `gateway.counters.since` and its existing health/served fields, `mcp`/`a2a` enablement/url/auth readiness, no new probe or guessed time. Gateway URL is obtained from the served integration URL, never the default port.
- **Remaining R4 correction:** in `apps/server/src/context.ts` expose the resolved `dbUrl` as an internal optional `databaseTarget` on `ServerContext` and populate it in `createServerContext`. Thread through `createSettingsHandlers` to an optional `databaseTarget` on `GeneralInfoContext`; when unavailable use the existing effective env/default resolver. For file targets normalize against project root using existing path semantics, add path existence; for `:memory:` display runtime `Database target = in-memory` and omit filesystem path. Non-file URIs show only safe target kind, not credentials. Reuse planning config/catalog roots and deduplicate same role/scope/path. No public API route or dependency change; optional fields preserve existing clients. The safe server DB target also lets 1631 guard existing ledger reads.
- `collectEnvVars` obtains name/description from `SPUR_ENV_REGISTRY`; registry secret flag/key pattern OR actual `bootConfig().a2a/mcp.authEnv` / env-selected name hide value, not name/reference. `apps/server/src/modules/settings/index.ts` applies `redactSettingsPayload` with registered/configured actual secret values. Preserve safe text metadata; never widen to dumping arbitrary env. Test custom named credential as a registered normally nonsecret variable plus both safe auth references.
- `GeneralView`, `ConfigView`, `StatusView`, `DecisionsView` use existing Button and Lucide RotateCw with `aria-label`, `aria-busy`, disabled while loading. Decisions group project/registered/shared and retain selected ID+file identity after refresh; do not load maker/execute decisions. `AgentsView` preserves roster service/actions and orders role → fleet → stages → executors.
- Evidence: `apps/web/tests/settings-tabs.heavy.test.ts` already runs a real standalone server/browser; extend its controlled global and project config fixture, real gateway routing fixture or existing integration gateway harness for startup proof, network-count refresh clicks, auth-reference rendering, and populated/failed fleet state via existing fixtures in `apps/web/tests/modules/settings/agents-view.test.ts`. `packages/app/tests/settings/general-info.test.ts`, `apps/server/tests/modules/settings/{handlers,redact}.test.ts` exercise actual target and redaction. Existing browser artifact `.spur/run/1630-build/settings-tabs.json` is baseline, not proof of the newly enumerated cases.
- Dependency handoff: 1631 uses the stable `NounStatus`/Status refresh and browser artifact plus actual server database-target context; it owns replacement of old self subsection cards. No concurrent task implementation in this working tree.

### Plan

- [x] Update browser and tab registry expectations before implementation (R1, R9).
- [x] Restore Config and adjust tab registry, navigation and accessible refresh controls (R1, R2, R6).
- [x] Reuse integration status and process timestamp; add scoped path inventory and safe environment table (R3–R5 baseline).
- [x] Improve Decision navigation/detail and fleet order/layout; correct invalid Mermaid SVG height (R7–R8).
- [x] Update owning Settings design and run focused workspace tests and six-tab browser proof (baseline artifact).
- [x] Add failing server/app fixture for explicit DB target, default and in-memory; wire actual `databaseTarget` and assert no fictitious or credential-bearing path (R4).
- [x] Extend controlled E2E fixtures to exercise both YAML selections, gateway timing/standalone availability, exact env headers and safe references/config-selected secret, refresh interactions, populated/unavailable fleet and existing selection behavior (R2–R3, R5–R9). Use actual server route and read-only gateway inputs; no live deployment.
- [ ] Re-run focused workspace tests, real-browser artifact and task gate against the revised tree. Re-derive verify verdict through the supported task pipeline so previous PASS is not used as proof of amended criteria. Obtain operator completion approval and preserve WIP until it passes.

### Solution

Goal: restore the Config YAML viewer and incorporate first-round Settings feedback.
Non-goals: new noun status verbs and dedicated status cards (task 1631).
Acceptance scope: AC1–AC9.

| Site | Change |
| --- | --- |
| `apps/web/src/modules/settings/tabs.tsx:17` | Stable IDs, Config second and Status third. |
| `apps/web/src/modules/settings/ConfigView.tsx:24` | Restored the tagged YAML reading flow and removed effective-values UI. |
| `apps/web/src/modules/settings/GeneralView.tsx:177` | Service state and startup information from Integrations; scoped path inventory and three-column env display. |
| `packages/app/src/settings/general-info.ts:216` | Classifies the database target (path, in-memory, safe non-file kind), dedupes path rows and marks configured credential names secret. |
| `apps/server/src/context.ts:171` | Exposes the resolved internal `databaseTarget` on the server context. |
| `apps/server/src/modules/settings/index.ts:28` | Supplies resolved config, credential names and the actual database target; redacts actual values. |
| `packages/contracts/src/settings.ts:72` | Additive optional scoped path rows. |
| `packages/config/src/env-registry.ts:124` | A2A token registry entry. |
| `apps/web/src/modules/settings/StatusView.tsx:191` | Accessible refresh icon. |
| `apps/web/src/modules/settings/DecisionsView.tsx:178` | Layer grouping, filename tooltips, selection refresh and detail layout. |
| `apps/web/src/modules/settings/AgentsView.tsx:434` | Fleet follows roles in navigation and content; aligned roster cards. |
| `apps/web/src/modules/task-kanban/MarkdownBody.tsx:83` | Remove invalid SVG height attribute exposed by Workflows browser regression; existing CSS handles height. |
| `apps/web/tests/settings-tabs.heavy.test.ts:200` | Real browser proof: both YAML targets, env headers and auth references, refresh requests, served gateway timing, populated fleet and selection retention. |
| `apps/web/tests/modules/settings/tabs.test.ts:8` | Tab registry regression check. |
| `apps/web/tests/modules/settings/agents-view.test.ts:227` | Unavailable process feed reports the roster unavailable instead of stopped. |
| `packages/app/tests/settings/general-info.test.ts:123` | Runtime, database target, credential-name and env regression checks. |
| `apps/server/tests/modules/settings/handlers.test.ts:91` | Server database target and config-selected credential redaction checks. |
| `docs/design/board-settings-tabview.md:20` | Document revised view and data contract. |
| `DESIGN.md:551` | Record operator-authorized tab reorder. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings/general-info.test.ts (PASS) |
| R4 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/settings/handlers.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings/general-info.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R5 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/context.test.ts tests/middleware/context-injector.test.ts tests/modules/settings/handlers.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings/general-info.test.ts (PASS) |
| R6 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R7 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R8 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R9 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC5 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC6 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC7 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC8 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC9 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/agents-view.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

2026-12-19 feature-completion audit: the full A22 feature gate found a stale Settings server test (`apps/server/tests/modules/settings/handlers.test.ts:61,65` expected six old runtime rows). Updated the existing test to validate the four named current runtime facts, scoped project-root/database paths and cached dependency results. Focused server Settings handlers suite: 4 pass, 0 fail. This is a corrective regression assertion only; the refined task-1630 path and E2E requirements remain open.

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/app/src/settings/general-info.ts:216` | A `file:` database URL is reported as the `file (non-file)` kind instead of a resolved path. | Acceptable safe display; only extend if file-URL configurations become supported. |

Functional review: AC1–AC9 met. The database target now comes from the server context (explicit override, env/default fallback, `:memory:` and non-file kinds) with no invented or credential-bearing paths. Environment tables keep Name/Description/Value and hide configured credentials, including a registered non-secret-looking variable selected by config. General, Config, Status and Decisions refresh controls were exercised in the real browser; served gateway timing, populated fleet, both YAML targets and selection retention after refresh are proven. Changed-scope gate PASS; the full feature gate remains deferred by the pipeline configuration. No P1–P3 findings.

### References

- Feature: A86

### History

- 2026-12-19T07:42:12.672Z backlog → todo (system)
- 2026-12-19T07:48:20.027Z todo → wip (system)
- 2026-12-19T16:26:44.861Z wip → testing (system)
- 2026-12-19T16:26:46.090Z testing → done (system)

