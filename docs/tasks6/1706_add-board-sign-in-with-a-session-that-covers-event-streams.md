---
schema_version: 1
name: Add Board sign-in with a session that covers event streams
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.741Z
updated_at: "2026-12-24T01:26:30.620Z"
feature_id: G93
priority: P1
tags:
  - auth
  - web
estimate_hours: 6

dependencies: ["1705"]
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

### Requirements

- [ ] R1. `POST /api/session` exchanges an operator or `api` credential for an HttpOnly, SameSite=Strict cookie that expires after 12 hours, `Secure` when the public scheme is HTTPS.
- [ ] R2. The same session works on a project server and through the gateway for pages, actions and all event streams.
- [ ] R3. Rotating the credential, revoking the caller or signing out ends access; open streams stop at the next keepalive.
- [ ] R4. Cross-site cookie writes are refused, and failed sign-ins are rate limited and say nothing about the reason.
- [ ] R5. An unauthenticated Board shows a sign-in view that is keyboard accessible and says where to find the credential.

### Acceptance Criteria

- [ ] AC1 — Board works after one sign-in (req: R1; R2; R3; R4; R5)

Task checks: real browser evidence for sign-in, a live event, a write and sign-out, on the direct port and through the gateway prefix.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Signed cookie with a key derived from the operator credential: project servers can verify it without shared state. Rejected: a session table, which every project server and the gateway would have to share.
- Never put a token in a URL, `localStorage` or readable script state.
- Read root `DESIGN.md` first; reuse existing form and dialog components.
- One 401 handler in `apps/web/src/lib/rpc-fetch.ts` and the stream wrappers opens the sign-in view; no per-tab logic.

### Plan

- [ ] 1. Write failing server tests for issue, tamper, expiry, rotation, sign-out and cross-site writes.
- [ ] 2. Add the session routes to the contract and server, and accept the cookie in the principal resolver for `/api/*` only.
- [ ] 3. Add the sign-in view and sign-out action; handle 401 in the RPC client and in `planning-events.ts`, `MemberTerminal.tsx` and `SystemEventsTab.tsx`.
- [ ] 4. Exercise it in a real browser, directly and through the gateway, with `localApi: require`; save screenshots under `.spur/run/`.
- [ ] 5. Run focused tests, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
