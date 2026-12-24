---
schema_version: 1
name: Add Board sign-in with a session that covers event streams
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.741Z
updated_at: "2026-12-24T02:57:39.838Z"
feature_id: G93
priority: P1
tags:
  - auth
  - web
estimate_hours: 6

dependencies: ["1705"]
ac_altitude: graduating
ac_numbering: task-local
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

- [ ] R1. `POST /api/session` exchanges an operator or `api` credential for an HttpOnly, SameSite=Strict cookie that expires after 12 hours, `Secure` when the public scheme is HTTPS.
- [ ] R2. The same session works on a project server and through the gateway for pages, actions and all event streams.
- [ ] R3. Credential rotation, caller revocation or expiry ends access and stops open streams on the next keepalive. Signing out clears the cookie and closes the signing-out browser’s streams.
- [ ] R4. Cross-site cookie writes are refused, and failed sign-ins are rate limited and say nothing about the reason.
- [ ] R5. An unauthenticated Board shows a sign-in view that is keyboard accessible and says where to find the credential.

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

- [ ] 1. Confirm the landed 1704/1705 principal, cookie-free API allowlist and upstream forwarded origin rules. Inventory protected streams and existing Board form primitives.
- [ ] 2. Write failing server/session and stream tests for issue, tampering, expiry, credential rotation/revocation, denied external local-token sign-in, generic throttling, cross-site writes and logout browser teardown.
- [ ] 3. Implement the shared session entry and keepalive authorization, then Board sign-in and sign-out with shared 401 and event-source handling.
- [ ] 4. Run real browser direct and prefixed gateway with `localApi: require`, HTTP and HTTPS-origin fixtures; verify sign-in, authenticated write, live events, cross-site denial and sign-out with sanitized screenshots under `.spur/run/`. Confirm an open stream stops on expiry or revocation.
- [ ] 5. Run focused server/web tests and task gate; attach browser artifact and resolved route/cookie contract to the task evidence for 1709 and 1711.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
