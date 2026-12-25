---
schema_version: 1
name: Require credentials for protected local API calls by default
status: done
template: standard
created_at: 2026-12-24T01:38:50.552Z
updated_at: "2026-12-25T17:35:16.839Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 3

dependencies: ["1712"]
done_forced: "false"
done_reason: unforced close
---

## 1713. Require credentials for protected local API calls by default

### Background

Implements feature R1 and R2. G93 establishes shared authorization; existing server boot auth wiring is at `apps/server/src/serve.ts:1024` and legacy bearer guard options at `apps/server/src/middleware/bearer-guard.ts:25`. Contract: docs/design/unified-auth-and-pairing.md §4.

Prerequisite: verify task 1711 and record the tag of a shipped release containing G93 before implementation. G93 is currently planned, so refresh source premises at execution. Manual handoff only.

Whole feature sizing: E12 D3 L3 C2 R2 = 22; decompose because config/compatibility retirement, request policy and integrated release certification have distinct review and proof boundaries. Auto planning approved; no implementation dispatch.

**Refine corrections (2026-12-23)**

- Baseline has legacy boot auth (`apps/server/src/serve.ts:1024`) rather than G93 localApi policy. Refined 1705 records first-hop gateway auth and synthesized forwarded metadata (`packages/app/src/services/project-gateway.ts:358`); wait for the shipped G93 implementation and 1712 cleanup before rebasing on those seams.
- Original 401 assertion conflated authentication and authorization. Distinguish missing/invalid credentials (401) from an authenticated but wrong-scope/project principal (403), and never apply explicit warn to either supplied invalid credentials or external/tunnel traffic.

### Requirements

- [x] R1. Default omitted server.auth.localApi to require at both project and gateway protected API ingress. Without valid credentials return 401 before any mutation or upstream warming; an authenticated caller outside allowed scope/project receives 403. Valid authorized tokens and Board sessions retain permitted behavior.
- [x] R2. Explicit warn permits strictly local requests with missing credentials and emits the existing deprecation event. It never admits invalid credentials, insufficient scope, or a request classified as external/tunneled. Preserve G93 sign-in, public liveness/static/card exceptions and session behavior.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Local API credentials are required by default (req: R1)
  Given isolated project and gateway listeners with localApi omitted or explicitly require
  When unauthenticated and invalid calls, under-scoped callers, and authorized tokens or Board sessions exercise protected routes
  Then missing or invalid credentials receive 401, forbidden callers receive 403, denied requests leave mutation and warm counters unchanged, and authorized access works

Scenario: AC2 — Explicit warn mode remains local only (req: R2)
  Given isolated listeners with localApi explicitly warn
  When strictly local, forwarded and tunnel-shaped traffic exercises protected routes without credentials or with bad credentials
  Then only the genuinely local requests with absent auth succeed and emit the warning; invalid credentials and external or tunneled omissions fail
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T03:05:14.032Z

Closed: require is the omitted default only. Explicit warn preserves the one local missing-credential compatibility path; it cannot relax scope/project authorization or external ingress.

#### Q&A entry — 2026-12-25T17:35:16.839Z

Operator decision A2 (2026-12-25) supersedes the release prerequisite recorded under A1: G93 and G94 ship in the same release, with no separate G93 warning release. Tradeoff accepted: users upgrading from v0.4.78 or earlier get no warning period; retired settings stop startup with upgrade guidance and local API calls need a credential immediately.

### Design

- Consume verified G93 shared auth/first-hop contract from 1705/1706 in shipped G93 plus 1712's unified-only config resolver. Flip the single default of `server.auth.localApi` from `warn` to `require` and remove default-warn fallbacks at project middleware, gateway root controls, and prefixed project API. Explicit `warn`/`require` remains valid; malformed policy remains a config error, not a fallback. Update runtime/file schema defaults, templates and help consistently. No new auth flag, handler-level bypass, compatibility branch or cookie/peer protocol changes.
- Keep G93's ingress classifier and gateway header/rebasing rules. Evaluate listener, true socket, loopback Host and ingress forwarding evidence before rewriting; synthetic routing headers on the upstream hop must not decide caller trust. Deny before handlers, warming or proxying; never substitute machine-local credentials for denied external calls. `warn` relaxation is only for absent auth on strictly local ingress; invalid presented token/session fails auth, verified but unauthorized remains 403. Keep scope, project restriction and CSRF behavior. Public health returns liveness only when uncredentialed; preserve the separately authorized sign-in exchange and public/static endpoints.
- Use observed G93 entry points and existing server bootstrap and gateway lifecycle tests for expiry/invalid/authz cases; `apps/server/tests/gateway-edge.test.ts` and `packages/app/tests/services/project-gateway-lifecycle.test.ts` anchor real route checks. 1714 owns integrated actual-browser and real service verification.

### Plan

- [x] 1. Verify 1711 receipt and shipped G93 release evidence, and check landed 1712 config/auth migrations. Inspect actual shared default consumers and loader/schema/template mirrors.
- [x] 2. Add failing direct and gateway tests for omitted, explicit require, and explicit warn across root and prefixed routes. Assert 401/403 reason and unchanged state/no warm on denied controls, including malformed bearer/session and tunnel-shaped forwarding.
- [x] 3. Flip the shared default, remove unchanged-configuration warn fallbacks and update its declaration and help. Preserve existing authorized requests, event emission and exact public route exceptions.
- [x] 4. Run focused config/server/gateway and task gates; supply the precise case matrix and fixture hooks to 1714.

### Solution

Goal: make `server.auth.localApi` default to `require` at every protected project and gateway API ingress while keeping explicit `warn` strictly local for absent credentials. Non-goals: no new auth flag or handler bypass; no cookie/peer protocol change; the integrated release-tag/browser certification belongs to 1714. AC ids: AC1, AC2 (R1, R2). Prerequisite note: 1711 PASS and 1712 landed; the shipped G93 release tag remains PENDING per 1712 operator decision A1 and is verified by 1714, so that evidence is recorded as unmet rather than satisfied.

| Site | Change |
| --- | --- |
| `packages/config/src/index.ts:1498`, `:1505`, `:1796`, `:1925` | Both Zod schemas and `buildConfigFromEnv` default omitted `localApi` to `require`; comments and env-resolution fallback align. |
| `packages/config/src/env-registry.ts:129` | `SPUR_AUTH_LOCAL_API` catalog default is now `require`. |
| `apps/cli/schemas/spur-config.schema.json:941` | Published JSON Schema default and description match the Zod SSOT (`require`). |
| `config/config.example.yaml:218` | Template comment and example show `require` as default with explicit `warn` compatibility. |
| `docs/help/environment_variables.md:36` | Help table default is `require`; explicit `warn` emits deprecation events. |
| `docs/design/unified-auth-and-pairing.md:65`, `:163`, `:189`, `:209` | Auth contract states `require` default; G93 warn history and G94 change recorded. |
| `docs/design/server-contracts.md:39` | Server contract describes default refusal and explicit-warn compatibility. |
| `docs/design/configuration-contracts.md:134` | Config table default is `require` with explicit-warn semantics. |
| `apps/server/src/middleware/api-auth.ts:41` | Project `/api/*` middleware resolves omitted/invalid config to `require` (fail-closed branch unchanged at `:44`). |
| `apps/server/src/gateway.ts:132` | Gateway startup resolves omitted `localApi` to `require` before root/prefixed routing. |
| `packages/app/src/services/project-gateway.ts:1956` | Shared gateway handler (root controls, health detail gate and prefixed project API) defaults to `require`. |
| `apps/cli/src/commands/self/serve.ts:127` | CLI gateway launch passes `require` when config omits `localApi`. |
| `packages/app/src/services/api-auth.ts:45` | Shared policy type comment matches the new default. |
| `packages/config/tests/config.test.ts:55` | Asserts omitted schema/env config defaults to `require` and explicit `warn` stays valid. |
| `apps/server/tests/unified-auth.test.ts:534`, `:538`, `:547` | Config/env mirror expectations updated to `require`. |
| `apps/server/tests/middleware/api-auth.test.ts:236` | Direct project API omitted-default test: 401 without mutation/warning, invalid credential 401, local token 200; explicit require/warn cases keep 401/403/state assertions. |
| `packages/app/tests/services/project-gateway-api-auth.test.ts:234` | Gateway omitted-default test across root control and prefixed API with unchanged counters/no upstream; explicit warn test adds invalid bearer and tunnel/Host refusal. |
| `apps/server/tests/helpers/api-auth.ts:31` | Legacy in-process app tests present the synthetic operator credential per request under the new require default. |
| `apps/server/tests/modules/settings/status-parity.test.ts:66`, `:157` | Real listener parity fixtures authenticate through the shared helper. |
| `apps/cli/tests/commands/serve-gateway.heavy.test.ts:131` | Heavy gateway fixture authenticates prefixed health probes with the configured operator token under the require default. |
| `apps/web/tests/settings-tabs.heavy.test.ts:133` | Browser settings fixture sets explicit local `warn` so its unrelated settings-tab proof keeps its local compatibility flow; board-session suites own the require/sign-in browser path. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/config/src/index.ts:1971, apps/server/src/middleware/api-auth.ts:41, apps/server/tests/middleware/api-auth.test.ts:236, packages/app/tests/services/project-gateway-api-auth.test.ts:234, packages/app/tests/services/project-gateway-api-auth.test.ts:132 |
| R2 | MET | packages/app/src/services/api-auth.ts:118, apps/server/tests/middleware/api-auth.test.ts:267, apps/server/tests/middleware/api-auth.test.ts:275, packages/app/tests/services/project-gateway-api-auth.test.ts:194 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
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

- 2026-12-24T19:15:56.861Z todo → wip (system)
- 2026-12-24T19:17:03.953Z wip → testing (system)
- 2026-12-24T19:17:04.301Z testing → done (system)

