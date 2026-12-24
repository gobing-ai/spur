---
schema_version: 1
name: Require credentials for protected local API calls by default
status: todo
template: standard
created_at: 2026-12-24T01:38:50.552Z
updated_at: "2026-12-24T01:40:27.265Z"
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

### Requirements

- [ ] R1. Set server.auth.localApi default to require and enforce it for protected project API and gateway controls. Missing or invalid credentials produce 401 without mutation.
- [ ] R2. Keep explicit warn confined to strictly local traffic, with deprecation event. Preserve G93 external/tunnel credential enforcement, public route exceptions, and authorized token/session behavior.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Local API credentials are required by default (req: R1)
  Given a G93-compatible config with no localApi override
  When an uncredentialed caller requests protected local API routes
  Then the call returns 401 without mutation and valid credentials work within scope
Scenario: AC2 — Explicit warn mode remains local only (req: R2)
  Given localApi is explicitly warn
  When local and tunneled callers omit credentials
  Then only strictly local traffic succeeds with a deprecation warning
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend the G93 shared local/external classifier and guard, and update the config default, using the existing gateway first-hop classification. Reject a request before side effects. Keep public liveness/static/sign-in and agent-card exceptions from G93. Avoid duplicating auth policy at routes. Verify default and explicit values in the schema and direct/gateway entry points. Dependent integrated task runs actual service and browser proof.

### Plan

- [ ] 1. Verify release prerequisite and post-G93 call sites; create failing direct and gateway tests for missing credentials and tunnel headers.
- [ ] 2. Change the unified default and remove any default-warn fallback; preserve explicit warn and public exceptions.
- [ ] 3. Exercise valid local, scoped and operator credentials and Board sessions; check missing or malformed auth never mutates; run focused tests and update config reference.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
