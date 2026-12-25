---
schema_version: 1
name: Retire legacy server auth configuration and migrate shipped surfaces
status: done
template: standard
created_at: 2026-12-24T01:38:50.537Z
updated_at: "2026-12-24T18:51:43.435Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 5

dependencies: ["1711"]
done_forced: "false"
done_reason: unforced close
---

## 1712. Retire legacy server auth configuration and migrate shipped surfaces

### Background

Implements feature R3, R4, R5 and R6. Existing raw-layer guard is checked before merge at `packages/config/src/loader.ts:313`, `packages/config/src/loader.ts:680`, `packages/config/src/loader.ts:683`. Legacy env declarations are at `packages/config/src/env-registry.ts:118`, `packages/config/src/env-registry.ts:139`; outbound member authEnv is at `packages/config/src/index.ts:585`. Existing consumers include `apps/server/src/serve.ts:1024`, `apps/server/src/modules/integrations/handlers.ts:37`, and `packages/app/src/services/project-gateway.ts:1312`. Contract: docs/design/unified-auth-and-pairing.md §4.

Prerequisite: verify task 1711 and record the tag of a shipped release containing G93 before implementation. G93 is currently planned, so refresh source premises at execution. Manual handoff only.

Whole feature sizing: E12 D3 L3 C2 R2 = 22; decompose because config/compatibility retirement, request policy and integrated release certification have distinct review and proof boundaries. Auto planning approved; no implementation dispatch.

**Refine corrections (2026-12-23)**

- The loader YAML-parses each layer before its raw-key guard and schema merge (`packages/config/src/loader.ts:398`, `:667`). Pin detection to schema-premerge and aggregate both layers without treating false/null as absence.
- `loadSpurConfig` can return without a file or from cache (`packages/config/src/loader.ts:221`); `buildConfigFromEnv` also accepts injected environment without loading files (`packages/config/src/index.ts:1881`). Use the same presence guard at both entry points after effective env population, and test the fallback and cache paths.
- The two retired variables name token variables. Outbound fleet authEnv and token value variables are valid inputs under the unified naming contract (`packages/app/src/services/a2a-member-transport.ts:417`). Match exact retired paths and selectors. 1711 is todo; re-audit actual G93 compat consumers against its shipped warning release before execution.

### Requirements

- [x] R1. Refuse any of the five retired server keys found in either parsed raw YAML layer before merge or schema validation. Aggregate diagnostics for every offending path and source file, including false or null values, and name a replacement without printing values.
- [x] R2. Reject either retired environment selector if set, including an empty value, after effective environment loading and regardless of config files or cache hits. Name the replacement without printing values.
- [x] R3. Preserve outbound fleet member authEnv, including credentials whose variable names are retained from the warning release, through config load and real authentication.
- [x] R4. Remove legacy server schema, compatibility branches, DTO/Board settings, snippets, templates and maintained help offerings in one change. Retain migration instructions and internal rejection vocabulary. Leave the local API default change to 1713.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Retired server auth keys fail config loading with upgrade guidance (req: R1)
  Given valid YAML in both isolated layers with multiple retired keys, including false and null
  When Spur loads the layers
  Then one redacted refusal names every offending file, exact key and replacement even when a key would otherwise be shadowed

Scenario: AC2 — Retired environment settings fail with upgrade guidance (req: R2)
  Given an empty or nonempty retired selector after normal environment loading and a warm-cache or absent-file case
  When Spur loads config or bootstraps from injected environment
  Then it rejects the defined selector and identifies server.auth.tokenEnv without showing the value

Scenario: AC3 — Fleet member authentication remains compatible (req: R3)
  Given a declared fleet member using an outbound authEnv and a synthetic receiver
  When the real member transport loads configuration and authenticates
  Then the receiver accepts its configured credential while the two retired server selector env names remain rejected

Scenario: AC4 — Shipped surfaces expose only unified server auth settings (req: R4)
  Given a G94 build with unified server auth and preserved outbound fleet settings
  When the operator inspects schema, templates, Board, client snippets and maintained help
  Then retired settings appear only in migration guidance and the unified options are available
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T03:05:08.999Z

Closed: retirement matches only five server config paths and two environment selectors. It preserves outbound fleet authEnv and configured token values; raw config loading checks file paths separately from injected effective environment checks.

### Design

- After verified G93 1711 and proof of a shipped warning release, extend the raw-layer validation boundary at `packages/config/src/loader.ts:667`. Inspect named own properties on plain mappings after YAML parsing and before merge/schema checks: `server.mcp.authEnv`, `server.a2a.authEnv`, both `server.{mcp,a2a}.allowUnauthenticated` keys and `server.allowUnauthenticatedApi`. Collect deterministic file/path/replacement-only entries for both layers. `authEnv` routes to `server.auth.tokenEnv`; MCP/A2A flags route to credentialed access; the API flag routes to credentialed access or explicit local-only `server.auth.localApi: warn`. Refusal is deliberate because merge/schema stripping could silently change access. No automatic operator config rewrite or broad authEnv name ban.
- Share the exact `SPUR_MCP_AUTH_ENV` / `SPUR_A2A_AUTH_ENV` selector presence check between the loader's pre-cache/no-file path and `buildConfigFromEnv`'s injected-env boundary. A defined empty string is present, `undefined` is absent. Check after existing machine env population (`apps/cli/src/index.ts:330`) so process exports and loaded dotenv both obey it. No parsing operator `.env` separately, leaking values, or silently dropping shadowed keys. Separate YAML layer errors from effective-env diagnostics so a source file is named only when known. Token value env names, `agent.fleet[].authEnv`, and its actual transport remain valid.
- Once G93 ships, enumerate exact consumers again in config/bootstrap, shared guard, gateway, exposure guard, Integrations contracts (`packages/contracts/src/integrations.ts`), Settings Board/backend, MCP client config/help and generated JSON schema/templates. Remove warning-release compatibility auth branches while preserving shared unified credentials, `api` input behavior and existing default `warn` until 1713 changes it. Do not remove MCP/A2A enabled switches or named operator token provisioning. Regression coverage belongs to `packages/config/tests/loader-layers.test.ts`, `apps/server/tests/server-config.test.ts`, gateway edge and integration fixtures; 1714 owns real release-tree proof.

### Plan

- [x] 1. Verify 1711 PASS receipt plus shipped G93 release tag/manifest and migration guidance. Use that released contract to identify current loader, injected-env adapter and consumers before editing. *(1711 PASS recorded; shipped G93 release tag is PENDING per operator decision A1 — recorded as unmet, not satisfied; 1714 owns the release-tree check.)*
- [x] 2. Write failing loader tests for each exact key in each layer and combined/suppressed values, empty and nonempty selectors from process-like env, cached/no-file loads and direct boot env. Assert deterministic redacted errors before any listener starts in isolated home.
- [x] 3. Implement rejection guards at the existing seams; remove runtime compatibility and legacy mappings, then update schema, templates, DTO, Settings Board, snippets/help and migration text. Preserve fleet authEnv and unified `tokenEnv` pointing to an existing token value name.
- [x] 4. Verify actual fleet member authentication against an isolated receiving endpoint and inspect generated surfaces for exact retired setting omissions. Run focused config, server and Board tests plus build, and task gate. Hand the unified-only contract to 1713 and 1714.

### Solution

**Goal.** Retire the G93 per-surface server auth configuration (five config keys, two environment selectors) with loud load-time rejection and upgrade guidance, remove the compatibility branches and shipped-surface offerings, and preserve outbound fleet member `authEnv` authentication.

**Non-goals.** Changing the `server.auth.localApi` default (`warn` → `require` stays with 1713); automatic operator config rewrite; the G94 release-tree proof (1714).

**ACs addressed.** R1, R2, R3, R4 (feature AC R3–R6).

**Prerequisite state (operator decision A1, 2026-12-24).** Task 1711 verified PASS (`.spur/run/1711-verdict.json`, task status `done` per escalation transcript). A shipped release containing G93 is **PENDING**: no release tag exists yet (HEAD is batch base `573fecb366`; latest tag `@gobing-ai/spur-v0.4.78` predates G93). This release gate is **not** recorded as satisfied; 1714 owns verifying the actual release tag/provenance on the integrated release tree.

**Change map**

| Site | Change |
| --- | --- |
| `packages/config/src/index.ts:37-55` | Added `RETIRED_SERVER_AUTH_ENV_VARS` (`SPUR_MCP_AUTH_ENV`/`SPUR_A2A_AUTH_ENV` → `server.auth.tokenEnv`) and shared `assertNoRetiredServerAuthEnv` presence check (defined empty string counts; no value printed). |
| `packages/config/src/index.ts:1492-1545` | `serverProtocolConfigSchema`: removed `allowUnauthenticatedApi`, `a2a.authEnv`, `a2a.allowUnauthenticated`, `mcp.authEnv`, `mcp.allowUnauthenticated`; `superRefine` now requires `server.auth.tokenEnv` when either surface is enabled. |
| `packages/config/src/index.ts:1782-1860` | App `configSchema`: same key removal and unified-token refinement. |
| `packages/config/src/index.ts:1911-1985` | `buildConfigFromEnv` rejects the retired selectors at the injected-env boundary and drops all legacy key/env mappings. |
| `packages/config/src/loader.ts:225` | `loadSpurConfig` checks the retired env selectors **before** the absent-layer short-circuit and cache lookup, so cache hits and no-file loads also fail. |
| `packages/config/src/loader.ts:385-410` | Raw-layer guard aggregates all five retired keys across both parsed YAML layers before merge/schema validation, including `false`/`null` and shadowed duplicates, naming file + path + replacement only. |
| `packages/config/src/loader.ts:750` | Guard invoked with `globalRaw`/`projectRaw` in `loadMergedConfig`. |
| `packages/config/src/env-registry.ts` | Removed the two retired selector entries and the single-surface `SPUR_A2A_TOKEN` row; `SPUR_MCP_TOKEN` documented as the default operator token variable. |
| `apps/server/src/middleware/bearer-guard.ts:41-260` | Removed legacy `authEnv`/`allowUnauthenticated` options and the per-process deprecation-warning ledger; guard accepts only unified `tokenEnv`, the machine-local loopback token, and caller credentials. `listenerAuthSettings` reads the resolved boot config's token variable name first, falling back to the env/config path (fails closed on unreadable config). |
| `apps/server/src/server-config.ts:8-105` | `ServerBootConfig`/`serverBootstrapConfig`: dropped `allowUnauthenticatedApi` and per-surface `authEnv`/`allowUnauthenticated`; keeps unified `auth.tokenEnv`, surface `enabled`, `mcp.namespace`. |
| `apps/server/src/serve.ts:1020-1050` | Exposure call uses unified `authTokenEnv` and surface switches only; removed the deprecated-flag warning logging. |
| `apps/server/src/gateway.ts:91-390` | Gateway options/exposure/`withGatewayMcp` use unified `tokenEnv`; removed the legacy token, unauthenticated fallback, and warning emissions. |
| `apps/server/src/modules/a2a/index.ts:100-350` | Listener settings reduced to `{ enabled }`; guard passes unified token only; error/refusal text names `server.auth.tokenEnv`; dropped deprecation warnings and anonymous fallback. |
| `apps/server/src/modules/mcp/index.ts:610-690` | Same for the MCP module; manifest tool child env blanks the unified token variable; `mcpSettings` exposes `tokenEnv` from boot config. |
| `apps/server/src/modules/integrations/handlers.ts:38-225` | Sources report the unified token variable name and presence only; removed `allowUnauthenticated` from the MCP/A2A integration sources. |
| `apps/server/src/modules/settings/index.ts:68-84` | General info credential names resolve from `boot.auth.tokenEnv` and `SPUR_AUTH_TOKEN_ENV` instead of the retired selector env vars. |
| `packages/contracts/src/integrations.ts:39-44` | Removed `allowUnauthenticated` from `integrationsAuthSchema` (DTO/Board settings retired). |
| `packages/app/src/services/exposure-guard.ts:16-175` | Exposure policy requires the unified token for enabled surfaces on external binds; removed `allowUnauthenticated`/`allowUnauthenticatedApi` branches; forwarding refusal names `server.auth.tokenEnv`. |
| `packages/app/src/services/integrations-service.ts:26-160` | Removed `allowUnauthenticated` from source ports and `authOf` projection. |
| `packages/app/src/services/mcp-client-config.ts:72-126` | Client config always renders the bearer from the configured operator token variable; Codex allowlist now carries `SPUR_AUTH_TOKEN_ENV`; guidance names `server.auth.tokenEnv`. |
| `packages/app/src/services/project-gateway.ts:91-1775` | Dropped `allowUnauthenticated` from gateway MCP auth shape; forwarded-token refusal messages name `server.auth.tokenEnv`. |
| `packages/app/src/services/project-gateway-html.ts:74` | Gateway HTML snapshot auth shape drops `allowUnauthenticated`. |
| `packages/app/src/services/global-env.ts:66` | Comment/mapping note: shipped global config names `server.auth.tokenEnv`. |
| `packages/app/src/settings/effective-config.ts:15-27` | Env override map now lists `SPUR_AUTH_TOKEN_ENV`/`SPUR_AUTH_LOCAL_API`; retired selector rows removed. |
| `apps/cli/src/commands/mcp.ts:230-290` | Single unified operator-token setting; retired selector or missing token refuses with `server.auth.tokenEnv`; removed allowUnauthenticated bypass. |
| `apps/cli/src/commands/self/serve.ts:120-140` | Gateway launch passes only `tokenEnv`, `env`, `localApi`. |
| `apps/web/src/lib/integration-helpers.ts:11-18` | Surface state derives from `tokenPresent` only. |
| `apps/web/src/modules/settings/GeneralView.tsx:374-380` | Removed the unauthenticated-access badge. |
| `apps/cli/schemas/spur-config.schema.json:925-990` | Regenerated mirror: removed the five retired server keys; describes unified token requirement. |
| `config/config.global.yaml:208-225` | Shipped global config migrated to `server.auth.tokenEnv: SPUR_MCP_TOKEN`; retired keys removed with migration note. |
| `config/config.example.yaml:222-232` | Example comments replaced with G94 retirement/migration guidance. |
| `apps/cli/config/config.global.yaml`, `apps/cli/config/config.example.yaml` | Regenerated bundle copies via `builder bundle-config config --source-root ../..`. |
| `.env.example:6-135,220-240` | Unified operator auth section (`SPUR_AUTH_TOKEN_ENV`, `SPUR_AUTH_LOCAL_API`, `SPUR_MCP_TOKEN`); removed per-surface selectors/tokens; retired section notes the two rejected selectors. |
| `plugins/sp/mcp.json:6` | Plugin default env allowlist uses `SPUR_AUTH_TOKEN_ENV` instead of `SPUR_MCP_AUTH_ENV`. |
| `plugins/sp/skills/spur-cli/references/{self,serve,mcp-tools}.md`, `docs/help/{cmd_serve,how_to_use_spur_for_daily_software_development,environment_variables}.md` | Help surfaces describe unified auth only; environment inventory notes retired selectors with migration guidance. |
| `docs/install.md:99-160,250-262` | Install guide migrated to unified `server.auth.tokenEnv` config and rejected-key migration steps. |
| `docs/design/{configuration-contracts,embedded-mcp-server,project-gateway,server-contracts,unified-mcp-a2a-orchestration,mcp-agent-adoption,a2a-member-transport,cli-contracts}.md`, `docs/00_ADR.md:2978-2998`, `docs/03_ARCHITECTURE.md:1578-1584` | Owning design satellites/ADR flagged the G94 retirement and unified-auth requirement; migration guidance retained. |
| `tests/setup.ts:145-160` | Hermetic test env deletes the retired selectors and protocol deployment switches leaked by an operator shell so test loads are not host-dependent. |
| `packages/config/tests/{config,loader-layers}.test.ts` | New coverage for env-selector rejection (empty/nonempty, no-file, warm-cache), aggregated raw-key refusal across layers incl. `false`/`null`/shadowed, and fleet `authEnv` preservation. |
| `apps/server/tests/{server-config,unified-auth,exposure-policy,serve,middleware/bearer-guard,middleware/api-auth}.test.ts`, `apps/server/tests/modules/**` | Migrated fixtures/assertions to unified `server.auth.tokenEnv`, removed legacy/allowUnauthenticated expectations, added retired-selector and DTO-absence assertions. |
| `packages/app/tests/{services/exposure-guard,services/mcp-client-config,services/project-gateway-exposure,services/project-gateway-html,services/a2a-http-client}.test.ts`, `packages/app/tests/settings/general-info.test.ts` | Rewritten G94 expectations and added fleet-member retained-credential real-receiver authentication test. |
| `apps/cli/tests/{commands/mcp,commands/mcp-gateway,gateway-mcp-ledger,mcp-agent-interop}.test.ts`, `scripts/commands/mcp-agent-interop.ts:182,549,666` | Migrated to unified token/env names and retired-selector rejection. |
| `apps/web/tests/settings-tabs.heavy.test.ts:40-58,128-140,236-246,268-280,500-512` | Fixture config migrated to `server.auth.tokenEnv`; env-inventory assertions updated; gateway-served simulation carries the operator credential required for external ingress. |

**Deferred (not a 1712 gap).** Release-tree proof and the G94 lane for the existing e2e scripts (`scripts/commands/a2a-two-install-e2e.ts`, `a2a-serve-e2e.ts`, `integrations-e2e.ts`, `delegate-workflow-e2e.ts`, `peer-auth-lane.ts`) still encode the G93 warning-period contract; the feature design assigns that integrated-release proof to 1714. 1713 owns changing the `server.auth.localApi` default to `require`.

**Probe evidence (public surfaces changed).** Ran two throwaway-root CLI probes (`self status --json` with `env -i` + isolated HOME):
- Retired env selectors: `{"error":{"code":"config","message":"Retired server auth environment settings are no longer supported: SPUR_MCP_AUTH_ENV (use server.auth.tokenEnv), SPUR_A2A_AUTH_ENV (use server.auth.tokenEnv). ..."}}`
- Retired raw keys in project `.spur/config.yaml`: `{"error":{"code":"config","message":"Retired server auth settings are no longer supported:\n  server.allowUnauthenticatedApi in <file> → use server.auth.localApi: warn ...\n  server.mcp.authEnv in <file> → use server.auth.tokenEnv\n..."}}`

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/config/src/loader.ts:356, packages/config/src/loader.ts:385, packages/config/src/loader.ts:750, packages/config/tests/loader-layers.test.ts:410, packages/config/tests/loader-layers.test.ts:451 |
| R2 | MET | packages/config/src/index.ts:37, packages/config/src/index.ts:47, packages/config/src/index.ts:1915, packages/config/src/loader.ts:225, packages/config/tests/config.test.ts:213, packages/config/tests/loader-layers.test.ts:493, packages/config/tests/loader-layers.test.ts:515 |
| R3 | MET | packages/config/tests/loader-layers.test.ts:473, packages/app/tests/services/a2a-http-client.test.ts:805 |
| R4 | MET | packages/config/src/index.ts:1492, packages/config/src/index.ts:1505, packages/config/src/index.ts:1782, packages/contracts/src/integrations.ts:39, apps/web/src/lib/integration-helpers.ts:11, apps/web/src/modules/settings/GeneralView.tsx:375, apps/cli/schemas/spur-config.schema.json:933, apps/server/tests/server-config.test.ts:66 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config.test.ts tests/env-registry.test.ts tests/loader-layers.test.ts tests/loader.test.ts (PASS) |
| AC2 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config.test.ts tests/env-registry.test.ts tests/loader-layers.test.ts tests/loader.test.ts (PASS) |
| AC3 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config.test.ts tests/env-registry.test.ts tests/loader-layers.test.ts tests/loader.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-http-client.test.ts tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/a2a-task-service.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/global-env.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/integrations-service.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/mcp-client-config.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts tests/settings/noun-status.test.ts (PASS) |
| AC4 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/exposure-policy.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/mcp-e2e.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/a2a/continuation-production.test.ts tests/modules/a2a/routes.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/spur-op-targeting.test.ts tests/modules/a2a/worker-routes.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/mcp-module.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/operation-parity.heavy.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/gateway-mcp-ledger.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/project-switcher-imported.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/integration-helpers.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts tests/peer-import-browser.heavy.test.ts tests/settings-tabs.heavy.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-http-client.test.ts tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/a2a-task-service.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/global-env.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/integrations-service.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/mcp-client-config.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts tests/settings/noun-status.test.ts (PASS), bunx biome check .env.example apps/cli/schemas/spur-config.schema.json apps/cli/src/commands/agent/caller.ts apps/cli/src/commands/agent/list.ts apps/cli/src/commands/agent/shared.ts apps/cli/src/commands/agent/status.ts apps/cli/src/commands/mcp.ts apps/cli/src/commands/projects.ts apps/cli/src/commands/self/serve.ts apps/cli/src/commands/shared-options.ts apps/cli/src/services/peer-ssh.ts apps/cli/src/status-runner.ts apps/cli/tests/commands/agent/caller.test.ts apps/cli/tests/commands/agent/status.test.ts apps/cli/tests/commands/mcp-gateway.test.ts apps/cli/tests/commands/mcp.test.ts apps/cli/tests/commands/serve-gateway.heavy.test.ts apps/cli/tests/gateway-mcp-ledger.test.ts apps/cli/tests/mcp-agent-interop.test.ts apps/cli/tests/services/peer-ssh.test.ts apps/server/src/bootstrap.ts apps/server/src/context.ts apps/server/src/gateway.ts apps/server/src/middleware/api-auth.ts apps/server/src/middleware/bearer-guard.ts apps/server/src/middleware/pipeline.ts apps/server/src/modules/a2a/index.ts apps/server/src/modules/events/index.ts apps/server/src/modules/health/index.ts apps/server/src/modules/integrations/handlers.ts apps/server/src/modules/mcp/index.ts apps/server/src/modules/observability/index.ts apps/server/src/modules/processes/index.ts apps/server/src/modules/registry.ts apps/server/src/modules/session/index.ts apps/server/src/modules/settings/index.ts apps/server/src/modules/sse/stream-helpers.ts apps/server/src/peer-listener.ts apps/server/src/serve.ts apps/server/src/server-config.ts apps/server/tests/app.test.ts apps/server/tests/board-module-api.test.ts apps/server/tests/board-modules.test.ts apps/server/tests/exposure-policy.test.ts apps/server/tests/gateway-mcp-routing.test.ts apps/server/tests/gateway-mcp.test.ts apps/server/tests/helpers/api-auth.ts apps/server/tests/helpers/operation-surfaces.ts apps/server/tests/mcp-e2e.test.ts apps/server/tests/middleware/api-auth.test.ts apps/server/tests/middleware/bearer-guard.test.ts apps/server/tests/middleware/pipeline.test.ts apps/server/tests/modules/a2a/continuation-production.test.ts apps/server/tests/modules/a2a/routes.test.ts apps/server/tests/modules/a2a/spur-op-routes.test.ts apps/server/tests/modules/a2a/spur-op-targeting.test.ts apps/server/tests/modules/a2a/worker-routes.test.ts apps/server/tests/modules/feature/handlers.test.ts apps/server/tests/modules/feature/transition-gate.test.ts apps/server/tests/modules/health.test.ts apps/server/tests/modules/inbox/handlers.test.ts apps/server/tests/modules/integrations/handlers.test.ts apps/server/tests/modules/mcp-module.test.ts apps/server/tests/modules/registry.test.ts apps/server/tests/modules/session/index.test.ts apps/server/tests/modules/settings/handlers.test.ts apps/server/tests/modules/settings/redact.test.ts apps/server/tests/modules/task/readiness.test.ts apps/server/tests/operation-parity.heavy.test.ts apps/server/tests/peer-import-health.test.ts apps/server/tests/peer-import-sync.test.ts apps/server/tests/peer-listener.test.ts apps/server/tests/peer-proxy.test.ts apps/server/tests/peers-ssh-rotate-unpair.test.ts apps/server/tests/peers.test.ts apps/server/tests/project-files.e2e.test.ts apps/server/tests/serve.test.ts apps/server/tests/server-config.test.ts apps/server/tests/static-assets.test.ts apps/server/tests/unified-auth.test.ts apps/web/src/components/BoardApp.tsx apps/web/src/components/LeftSidebar.tsx apps/web/src/components/ProjectSwitcher.tsx apps/web/src/components/SignInView.tsx apps/web/src/lib/board-session.ts apps/web/src/lib/event-sources.ts apps/web/src/lib/integration-helpers.ts apps/web/src/lib/planning-events.ts apps/web/src/lib/rpc-client.ts apps/web/src/lib/rpc-fetch.ts apps/web/src/modules/projects/MemberTerminal.tsx apps/web/src/modules/settings/GeneralView.tsx apps/web/tests/board-session-browser.heavy.test.ts apps/web/tests/components/project-switcher-imported.test.ts apps/web/tests/components/session-ui.test.tsx apps/web/tests/lib/board-session.test.ts apps/web/tests/lib/event-sources.test.ts apps/web/tests/peer-import-browser.heavy.test.ts apps/web/tests/settings-tabs.heavy.test.ts apps/web/tests/test-helpers/rpc-client-mock.ts config/config.example.yaml config/config.global.yaml config/test-lanes.json docs/reports/a2a-two-install-e2e-receipt.json packages/app/src/index.ts packages/app/src/services/a2a-member-address.ts packages/app/src/services/a2a-member-transport.ts packages/app/src/services/a2a-remote-dialog.ts packages/app/src/services/a2a-task-service.ts packages/app/src/services/agent-process-status.ts packages/app/src/services/api-auth.ts packages/app/src/services/board-session.ts packages/app/src/services/caller-registry.ts packages/app/src/services/exposure-guard.ts packages/app/src/services/fleet-service.ts packages/app/src/services/gateway-daemon.ts packages/app/src/services/global-env.ts packages/app/src/services/hub-profile-doctor.ts packages/app/src/services/integrations-service.ts packages/app/src/services/local-ingress.ts packages/app/src/services/local-token.ts packages/app/src/services/loopback-client.ts packages/app/src/services/mcp-client-config.ts packages/app/src/services/member-dispatch.ts packages/app/src/services/peer-certificate.ts packages/app/src/services/peer-imports.ts packages/app/src/services/peer-pairing.ts packages/app/src/services/peer-store.ts packages/app/src/services/peer-sync.ts packages/app/src/services/project-gateway-html.ts packages/app/src/services/project-gateway.ts packages/app/src/services/project-start.ts packages/app/src/services/project-stop.ts packages/app/src/services/projects-summary.ts packages/app/src/services/self-status.ts packages/app/src/services/session-rate-limit.ts packages/app/src/settings/effective-config.ts packages/app/src/settings/noun-status.ts packages/app/tests/services/a2a-http-client.test.ts packages/app/tests/services/a2a-member-address.test.ts packages/app/tests/services/a2a-member-transport.test.ts packages/app/tests/services/a2a-remote-dialog.test.ts packages/app/tests/services/a2a-task-service.test.ts packages/app/tests/services/api-auth.test.ts packages/app/tests/services/board-session.test.ts packages/app/tests/services/caller-registry.test.ts packages/app/tests/services/exposure-guard.test.ts packages/app/tests/services/imported-fleet-members.test.ts packages/app/tests/services/local-ingress.test.ts packages/app/tests/services/local-token.test.ts packages/app/tests/services/loopback-client.test.ts packages/app/tests/services/mcp-client-config.test.ts packages/app/tests/services/peer-certificate.test.ts packages/app/tests/services/peer-imports.test.ts packages/app/tests/services/peer-pairing.test.ts packages/app/tests/services/peer-store.test.ts packages/app/tests/services/peer-sync.test.ts packages/app/tests/services/project-gateway-api-auth.test.ts packages/app/tests/services/project-gateway-counters.test.ts packages/app/tests/services/project-gateway-dial.test.ts packages/app/tests/services/project-gateway-events.test.ts packages/app/tests/services/project-gateway-exposure.test.ts packages/app/tests/services/project-gateway-forwarded.test.ts packages/app/tests/services/project-gateway-html.test.ts packages/app/tests/services/project-gateway-lifecycle.test.ts packages/app/tests/services/project-gateway-mcp.test.ts packages/app/tests/services/project-gateway-session.test.ts packages/app/tests/services/project-gateway.test.ts packages/app/tests/services/projects-summary.test.ts packages/app/tests/services/self-status-gateway.test.ts packages/app/tests/services/session-rate-limit.test.ts packages/app/tests/settings/general-info.test.ts packages/config/src/env-registry.ts packages/config/src/index.ts packages/config/src/loader.ts packages/config/tests/config.test.ts packages/config/tests/loader-layers.test.ts packages/contracts/src/integrations.ts packages/domain/src/index.ts packages/domain/src/local-files.ts packages/domain/tests/local-files.test.ts plugins/sp/mcp.json scripts/commands/a2a-two-install-e2e.ts scripts/commands/mcp-agent-interop.ts scripts/commands/peer-auth-lane-harness.ts scripts/commands/peer-auth-lane.ts tests/setup.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-24T14:26:14.539Z todo → wip (system)
- 2026-12-24T18:51:43.122Z wip → testing (system)
- 2026-12-24T18:51:43.429Z testing → done (system)

