---
schema_version: 1
name: Require credentials for protected local API calls by default
status: todo
template: standard
created_at: 2026-12-24T01:38:50.552Z
updated_at: "2026-12-24T03:05:14.806Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 3

dependencies: ["1712"]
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

- [ ] R1. Default omitted server.auth.localApi to require at both project and gateway protected API ingress. Without valid credentials return 401 before any mutation or upstream warming; an authenticated caller outside allowed scope/project receives 403. Valid authorized tokens and Board sessions retain permitted behavior.
- [ ] R2. Explicit warn permits strictly local requests with missing credentials and emits the existing deprecation event. It never admits invalid credentials, insufficient scope, or a request classified as external/tunneled. Preserve G93 sign-in, public liveness/static/card exceptions and session behavior.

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

### Design

- Consume verified G93 shared auth/first-hop contract from 1705/1706 in shipped G93 plus 1712's unified-only config resolver. Flip the single default of `server.auth.localApi` from `warn` to `require` and remove default-warn fallbacks at project middleware, gateway root controls, and prefixed project API. Explicit `warn`/`require` remains valid; malformed policy remains a config error, not a fallback. Update runtime/file schema defaults, templates and help consistently. No new auth flag, handler-level bypass, compatibility branch or cookie/peer protocol changes.
- Keep G93's ingress classifier and gateway header/rebasing rules. Evaluate listener, true socket, loopback Host and ingress forwarding evidence before rewriting; synthetic routing headers on the upstream hop must not decide caller trust. Deny before handlers, warming or proxying; never substitute machine-local credentials for denied external calls. `warn` relaxation is only for absent auth on strictly local ingress; invalid presented token/session fails auth, verified but unauthorized remains 403. Keep scope, project restriction and CSRF behavior. Public health returns liveness only when uncredentialed; preserve the separately authorized sign-in exchange and public/static endpoints.
- Use observed G93 entry points and existing server bootstrap and gateway lifecycle tests for expiry/invalid/authz cases; `apps/server/tests/gateway-edge.test.ts` and `packages/app/tests/services/project-gateway-lifecycle.test.ts` anchor real route checks. 1714 owns integrated actual-browser and real service verification.

### Plan

- [ ] 1. Verify 1711 receipt and shipped G93 release evidence, and check landed 1712 config/auth migrations. Inspect actual shared default consumers and loader/schema/template mirrors.
- [ ] 2. Add failing direct and gateway tests for omitted, explicit require, and explicit warn across root and prefixed routes. Assert 401/403 reason and unchanged state/no warm on denied controls, including malformed bearer/session and tunnel-shaped forwarding.
- [ ] 3. Flip the shared default, remove unchanged-configuration warn fallbacks and update its declaration and help. Preserve existing authorized requests, event emission and exact public route exceptions.
- [ ] 4. Run focused config/server/gateway and task gates; supply the precise case matrix and fixture hooks to 1714.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
