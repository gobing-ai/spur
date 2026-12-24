---
schema_version: 1
name: Retire legacy server auth configuration and migrate shipped surfaces
status: todo
template: standard
created_at: 2026-12-24T01:38:50.537Z
updated_at: "2026-12-24T03:05:09.829Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 5

dependencies: ["1711"]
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

- [ ] R1. Refuse any of the five retired server keys found in either parsed raw YAML layer before merge or schema validation. Aggregate diagnostics for every offending path and source file, including false or null values, and name a replacement without printing values.
- [ ] R2. Reject either retired environment selector if set, including an empty value, after effective environment loading and regardless of config files or cache hits. Name the replacement without printing values.
- [ ] R3. Preserve outbound fleet member authEnv, including credentials whose variable names are retained from the warning release, through config load and real authentication.
- [ ] R4. Remove legacy server schema, compatibility branches, DTO/Board settings, snippets, templates and maintained help offerings in one change. Retain migration instructions and internal rejection vocabulary. Leave the local API default change to 1713.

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

- [ ] 1. Verify 1711 PASS receipt plus shipped G93 release tag/manifest and migration guidance. Use that released contract to identify current loader, injected-env adapter and consumers before editing.
- [ ] 2. Write failing loader tests for each exact key in each layer and combined/suppressed values, empty and nonempty selectors from process-like env, cached/no-file loads and direct boot env. Assert deterministic redacted errors before any listener starts in isolated home.
- [ ] 3. Implement rejection guards at the existing seams; remove runtime compatibility and legacy mappings, then update schema, templates, DTO, Settings Board, snippets/help and migration text. Preserve fleet authEnv and unified `tokenEnv` pointing to an existing token value name.
- [ ] 4. Verify actual fleet member authentication against an isolated receiving endpoint and inspect generated surfaces for exact retired setting omissions. Run focused config, server and Board tests plus build, and task gate. Hand the unified-only contract to 1713 and 1714.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
