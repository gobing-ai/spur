---
schema_version: 1
name: Add Board sign-in with a session that covers event streams
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.741Z
updated_at: "2026-12-24T10:47:55.604Z"
feature_id: G93
priority: P1
tags:
  - auth
  - web
estimate_hours: 6

dependencies: ["1705"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1706. Add Board sign-in with a session that covers event streams

### Background

Once `/api/*` checks credentials, the Board needs a way to sign in. Tunnel users need it from the first release. `EventSource` cannot send an Authorization header, so live streams need a cookie.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E6 D1 L3 C1 R1 = 12 → decompose; the UI slice reviews separately from the API guard.

Verified premises (2026-12-23):

- The planning stream uses `EventSource`: `apps/web/src/lib/planning-events.ts:24`
- The terminal stream uses `EventSource`: `apps/web/src/modules/projects/MemberTerminal.tsx:192`
- The events tab uses `EventSource`: `apps/web/src/modules/observability/SystemEventsTab.tsx:924`
- Cross-site protection already sits in the pipeline: `apps/server/src/middleware/pipeline.ts:68`
- The gateway passes `Set-Cookie` through: `packages/app/src/services/project-gateway.ts:493`

**Refine corrections (2026-12-23)**

- The shared cookie design and feature R4 promise browser sign-out, not revocation of copied stateless cookies. Specify cookie clearing and client stream teardown on sign-out; retain server stream cutoff at keepalive on credential invalidation, rotation or expiry.
- Existing `EventSource` clients and gateway cookie forwarding are confirmed. A2A/MCP stay bearer-only; apply real browser proof to direct and prefixed routes. Await 1705 mounted API policy and 1704 shared resolver/key source.

### Requirements

- [x] R1. `POST /api/session` exchanges an operator or `api` credential for an HttpOnly, SameSite=Strict cookie that expires after 12 hours, `Secure` when the public scheme is HTTPS.
- [x] R2. The same session works on a project server and through the gateway for pages, actions and all event streams.
- [x] R3. Credential rotation, caller revocation or expiry ends access and stops open streams on the next keepalive. Signing out clears the cookie and closes the signing-out browser’s streams.
- [x] R4. Cross-site cookie writes are refused, and failed sign-ins are rate limited and say nothing about the reason.
- [x] R5. An unauthenticated Board shows a sign-in view that is keyboard accessible and says where to find the credential.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Board works after one sign-in (req: R1; R2; R3; R4; R5)
  Given a direct and a gateway browser with require policy and no session
  When each signs in, receives a live event, performs a protected write, attempts a cross-site write, and signs out
  Then only same-origin authorized actions succeed, cookie attributes and keyboard flow are correct, and sign-out ends browser access and live streams
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T02:57:11.614Z

Closed: browser sign-out clears the cookie and closes its streams. Server-side credential expiry, rotation or revocation terminates protected streams on keepalive. Individual copied-cookie revocation would require shared session state and is outside the approved stateless design.

### Design

- Use `POST /api/session` for credential exchange and `DELETE /api/session` to clear the cookie. Integrate with 1705's API gate and owned contract/router; check the shared 1704 principal and project restrictions before issue. Local token is accepted only under the local ingress rule; tunnel sign-in requires a credential valid for external ingress. Derive signing and verification consistently from the shared server operator credential, with the machine-local secret for local-only operation when no operator token is configured. Version claims with principal identity, shared credential generation, scope/project restrictions and expiry. Verify current caller record and credential generation on every request and each protected stream keepalive; a missing/revoked/rotated record or expired claim ends access. Use constant-time signature verification through established runtime primitives. Never put credential values in URL, storage or client-readable state.
- Host-only HttpOnly SameSite=Strict cookie with path `/` for gateway prefix reuse, 12h max age, Secure on trusted public HTTPS. Use existing gateway cookie preservation (`project-gateway.ts:493`), origin checking before rewrite, and server pipeline CSRF for cookie writes; bearer clients continue their existing path. Common throttling at the sign-in ingress by trusted client identity; generic failures, no secret values. Signing out clears the browser cookie and closes that browser's tracked event sources immediately. Stateless cookies are not individually server-revoked; server-side rotation/revocation/expiry terminates existing streams on their next keepalive. Never accept cookies for A2A/MCP, peer TLS or arbitrary fetch targets.
- Read root `DESIGN.md` before UI edits. Use shared 401 handling in `apps/web/src/lib/rpc-fetch.ts` and existing session/view conventions. Enumerate protected SSE entry points, including planning, terminal and observability; reuse keepalive seam in `apps/server/src/modules/sse/stream-helpers.ts` without per-tab authorization, and manage cleanup of reconnect listeners. 1709 depends on this cookie/origin contract to render imported Board via the local gateway, while remote credential replacement remains 1709's job.

### Plan

- [x] 1. Confirm the landed 1704/1705 principal, cookie-free API allowlist and upstream forwarded origin rules. Inventory protected streams and existing Board form primitives.
- [x] 2. Write failing server/session and stream tests for issue, tampering, expiry, credential rotation/revocation, denied external local-token sign-in, generic throttling, cross-site writes and logout browser teardown.
- [x] 3. Implement the shared session entry and keepalive authorization, then Board sign-in and sign-out with shared 401 and event-source handling.
- [x] 4. Run real browser direct and prefixed gateway with `localApi: require`, HTTP and HTTPS-origin fixtures; verify sign-in, authenticated write, live events, cross-site denial and sign-out with sanitized screenshots under `.spur/run/`. Confirm an open stream stops on expiry or revocation.
- [x] 5. Run focused server/web tests and task gate; attach browser artifact and resolved route/cookie contract to the task evidence for 1709 and 1711.

### Solution

Goal: Board sign-in exchanges an operator/local/`api` credential for a 12-hour HttpOnly SameSite=Strict session cookie that covers pages, actions and every protected SSE stream directly and through the gateway.

Non-goals: server-side revocation of copied stateless cookies; remote credential replacement for imported Board routes (1709); machine pairing (1707/1708).

AC ids: AC1 (R1, R2, R3, R4, R5).

| Site | Change |
| --- | --- |
| `packages/app/src/services/board-session.ts:26` | Shared session module: HMAC-SHA256 claims (version, principal, shared credential generation, scopes/projects, 12h expiry), constant-time verification against the operator credential or machine-local secret, current caller-record/generation checks, cookie serialize/clear and cookie-write origin guard. |
| `packages/app/src/services/board-session.ts:397` | Shared `POST /api/session` exchange and `DELETE /api/session` clear responses with generic failures, 12h Max-Age, Secure on trusted HTTPS (`x-forwarded-proto`) and failed sign-in throttling. |
| `packages/app/src/services/session-rate-limit.ts:26` | Process-wide per-client failed sign-in limiter (5 failures/60s window, reset on success). |
| `packages/app/src/services/caller-registry.ts:424` | `currentCallerRecord` re-reads the active caller record (missing/revoked/expired → null) for session verification. |
| `packages/app/src/services/api-auth.ts:102` | `/api/*` authorization accepts the Board session cookie when no bearer is presented; caller session scope/project limits and invalid-cookie 401s are enforced; bearer clients keep their existing path. |
| `packages/app/src/services/project-gateway.ts:1875` | Gateway treats `/<prefix>/api/session` POST/DELETE as the session exchange (CSRF origin check before rewrite, ingress throttle, Set-Cookie preservation, HTTPS forwarded proto), and accepts valid session cookies on prefixed API and root lifecycle routes. |
| `packages/app/src/services/project-gateway.ts:1724` | Gateway `/api/session` root exchange and HTTPS-origin detection (`requestUsesHttps`). |
| `packages/app/src/services/project-gateway.ts:399` | Upstream header path forwards `x-forwarded-proto: https` for HTTPS-origin session responses so the project server marks the cookie Secure. |
| `apps/server/src/middleware/api-auth.ts:128` | API gate keeps the opening credential facts and re-runs authorization for protected SSE keepalives (`apiAuthRevalidate`, `isApiStreamStillAuthorized`); `/api/session` DELETE is reserved alongside POST. |
| `apps/server/src/modules/session/index.ts:21` | Project server `sessionModule` mounts POST/DELETE `/api/session`, derives local ingress/token env/target project from the 1705 gate and throttles only direct ingress. |
| `apps/server/src/modules/registry.ts:35` | Registers the session module in the built-in order. |
| `apps/server/src/modules/sse/stream-helpers.ts:11` | Shared keepalive seam gains a keepalive guard and test interval seam; every protected stream re-checks its opening credential. |
| `apps/server/src/modules/events/index.ts:281` | Planning SSE keepalive revalidates the credential and tears the stream down when access ends. |
| `apps/server/src/modules/processes/index.ts:199` | Terminal/process SSE keepalive revalidates the credential and tears down when access ends. |
| `apps/server/src/modules/observability/index.ts:201` | Tool-use SSE keepalive revalidates the credential and tears down when access ends. |
| `apps/web/src/lib/rpc-fetch.ts:20` | Shared 401 handling closes tracked streams and shows the sign-in view (`notifyAuthRequired`); stream errors can request one auth probe (`requestAuthCheck`). |
| `apps/web/src/lib/event-sources.ts:8` | Browser EventSource registry; sign-out/401 closes every tracked source immediately. |
| `apps/web/src/lib/planning-events.ts:28` | Shared planning stream registers with the tracker, probes auth on error and cleans up its reconnect listeners. |
| `apps/web/src/modules/projects/MemberTerminal.tsx:196` | Terminal EventSource registers with the tracker, probes auth on error and cleans up untrack/reconnect timers. |
| `apps/web/src/components/SignInView.tsx:11` | Keyboard-accessible sign-in form (autofocus, labeled password input, Tab/Enter submit), states where the operator/local/caller credential lives, clears the field from the DOM and keeps the token out of URL/storage/state. |
| `apps/web/src/components/BoardApp.tsx:56` | Auth gate probes `/api/project` before loading the Board, listens for 401/stream-auth events, and renders the sign-in view until the session cookie works. |
| `apps/web/src/components/LeftSidebar.tsx:144` | Sidebar footer sign-out control. |
| `apps/web/src/lib/board-session.ts:10` | `signOutBoard` closes tracked streams first, calls `DELETE /api/session` with same-origin credentials, then opens the sign-in view. |

Verification evidence:

- `cd packages/app && bun test --timeout 20000 tests/services/board-session.test.ts tests/services/project-gateway-session.test.ts tests/services/session-rate-limit.test.ts tests/services/api-auth.test.ts` → 16 pass.
- `cd apps/server && bun test --timeout 20000 tests/modules/session/index.test.ts tests/middleware/api-auth.test.ts tests/modules/registry.test.ts` → 15 pass (including SSE keepalive cutoff on operator rotation, caller revocation and caller expiry).
- `cd apps/web && bun test --timeout 20000 tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts` → 7 pass.
- `cd apps/web && bun test --timeout 300000 tests/board-session-browser.heavy.test.ts` → 3 pass (direct HTTP, prefixed gateway HTTP, HTTPS-origin gateway; sign-in with keyboard, protected write 200, live event, cross-site 403, sign-out 401 + tracked sources closed, stream cut on caller revocation).
- `bun apps/cli/src/index.ts task gate 1706 light` → light gate PASS (116 changed files, 15 checks; receipt `.spur/run/1706-check-receipt.json`).
- Browser artifact and resolved route/cookie contract for 1709/1711: `.spur/run/1706-auth/receipt.json` (routes: `POST /api/session`, `DELETE /api/session`, direct `/api`, gateway `/proj/api`; cookie `spur_board_session; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200; host-only; Secure on trusted HTTPS`) with sanitized screenshots `.spur/run/1706-auth/{direct,gateway,https}-{signin,signed-in,signed-out}.png`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R5 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/board-session-browser.heavy.test.ts tests/components/session-ui.test.tsx tests/lib/board-session.test.ts tests/lib/event-sources.test.ts tests/lib/planning-events.test.ts tests/lib/rpc-client.test.ts tests/lib/rpc-fetch.test.ts (PASS), bunx biome check apps/cli/schemas/spur-config.schema.json apps/cli/src/commands/agent/caller.ts apps/cli/src/commands/agent/list.ts apps/cli/src/commands/agent/shared.ts apps/cli/src/commands/agent/status.ts apps/cli/src/commands/mcp.ts apps/cli/src/commands/self/serve.ts apps/cli/src/status-runner.ts apps/cli/tests/commands/agent/caller.test.ts apps/cli/tests/commands/mcp-gateway.test.ts apps/cli/tests/commands/mcp.test.ts apps/cli/tests/commands/serve-gateway.heavy.test.ts apps/server/src/bootstrap.ts apps/server/src/context.ts apps/server/src/gateway.ts apps/server/src/middleware/api-auth.ts apps/server/src/middleware/bearer-guard.ts apps/server/src/middleware/pipeline.ts apps/server/src/modules/a2a/index.ts apps/server/src/modules/events/index.ts apps/server/src/modules/integrations/handlers.ts apps/server/src/modules/mcp/index.ts apps/server/src/modules/observability/index.ts apps/server/src/modules/processes/index.ts apps/server/src/modules/registry.ts apps/server/src/modules/session/index.ts apps/server/src/modules/sse/stream-helpers.ts apps/server/src/serve.ts apps/server/src/server-config.ts apps/server/tests/app.test.ts apps/server/tests/board-module-api.test.ts apps/server/tests/board-modules.test.ts apps/server/tests/gateway-mcp-routing.test.ts apps/server/tests/helpers/api-auth.ts apps/server/tests/helpers/operation-surfaces.ts apps/server/tests/middleware/api-auth.test.ts apps/server/tests/middleware/pipeline.test.ts apps/server/tests/modules/feature/handlers.test.ts apps/server/tests/modules/feature/transition-gate.test.ts apps/server/tests/modules/health.test.ts apps/server/tests/modules/inbox/handlers.test.ts apps/server/tests/modules/integrations/handlers.test.ts apps/server/tests/modules/registry.test.ts apps/server/tests/modules/session/index.test.ts apps/server/tests/modules/settings/handlers.test.ts apps/server/tests/modules/settings/redact.test.ts apps/server/tests/modules/task/readiness.test.ts apps/server/tests/project-files.e2e.test.ts apps/server/tests/serve.test.ts apps/server/tests/static-assets.test.ts apps/server/tests/unified-auth.test.ts apps/web/src/components/BoardApp.tsx apps/web/src/components/LeftSidebar.tsx apps/web/src/components/SignInView.tsx apps/web/src/lib/board-session.ts apps/web/src/lib/event-sources.ts apps/web/src/lib/planning-events.ts apps/web/src/lib/rpc-client.ts apps/web/src/lib/rpc-fetch.ts apps/web/src/modules/projects/MemberTerminal.tsx apps/web/tests/board-session-browser.heavy.test.ts apps/web/tests/components/session-ui.test.tsx apps/web/tests/lib/board-session.test.ts apps/web/tests/lib/event-sources.test.ts apps/web/tests/test-helpers/rpc-client-mock.ts config/test-lanes.json packages/app/src/index.ts packages/app/src/services/a2a-remote-dialog.ts packages/app/src/services/agent-process-status.ts packages/app/src/services/api-auth.ts packages/app/src/services/board-session.ts packages/app/src/services/caller-registry.ts packages/app/src/services/exposure-guard.ts packages/app/src/services/gateway-daemon.ts packages/app/src/services/hub-profile-doctor.ts packages/app/src/services/local-ingress.ts packages/app/src/services/local-token.ts packages/app/src/services/loopback-client.ts packages/app/src/services/project-gateway.ts packages/app/src/services/project-start.ts packages/app/src/services/project-stop.ts packages/app/src/services/projects-summary.ts packages/app/src/services/self-status.ts packages/app/src/services/session-rate-limit.ts packages/app/src/settings/noun-status.ts packages/app/tests/services/a2a-remote-dialog.test.ts packages/app/tests/services/api-auth.test.ts packages/app/tests/services/board-session.test.ts packages/app/tests/services/caller-registry.test.ts packages/app/tests/services/local-ingress.test.ts packages/app/tests/services/local-token.test.ts packages/app/tests/services/loopback-client.test.ts packages/app/tests/services/project-gateway-api-auth.test.ts packages/app/tests/services/project-gateway-counters.test.ts packages/app/tests/services/project-gateway-dial.test.ts packages/app/tests/services/project-gateway-events.test.ts packages/app/tests/services/project-gateway-forwarded.test.ts packages/app/tests/services/project-gateway-lifecycle.test.ts packages/app/tests/services/project-gateway-mcp.test.ts packages/app/tests/services/project-gateway-session.test.ts packages/app/tests/services/project-gateway.test.ts packages/app/tests/services/projects-summary.test.ts packages/app/tests/services/self-status-gateway.test.ts packages/app/tests/services/session-rate-limit.test.ts packages/config/src/env-registry.ts packages/config/src/index.ts packages/domain/src/index.ts packages/domain/src/local-files.ts (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G93

### History

- 2026-12-24T10:46:26.008Z todo → wip (system)
- 2026-12-24T10:47:55.305Z wip → testing (system)
- 2026-12-24T10:47:55.599Z testing → done (system)

