---
schema_version: 1
name: Prove G94 auth retirement on the integrated release tree
status: todo
template: standard
created_at: 2026-12-24T01:38:50.553Z
updated_at: "2026-12-24T01:40:28.276Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 4

dependencies: ["1713"]
---

## 1714. Prove G94 auth retirement on the integrated release tree

### Background

Implements feature R7 and owns integrated acceptance evidence for R1–R6. Existing repeatable harness `scripts/commands/a2a-two-install-e2e.ts:40` and package command `package.json:104`. Contract: docs/design/unified-auth-and-pairing.md §4 G94 integrated acceptance proof.

Prerequisite: verify task 1711 and record the tag of a shipped release containing G93 before implementation. G93 is currently planned, so refresh source premises at execution. Manual handoff only.

Whole feature sizing: E12 D3 L3 C2 R2 = 22; decompose because config/compatibility retirement, request policy and integrated release certification have distinct review and proof boundaries. Auto planning approved; no implementation dispatch.

### Requirements

- [ ] R1. Verify task 1711 and a shipped G93 release before implementation and record the release/tag and receipt reference.
- [ ] R2. Extend the existing two-install E2E lane with isolated synthetic config, actual server/gateway requests, retired-config startup failures, authorized fleet call, and real browser direct/gateway session and event stream.
- [ ] R3. Capture R1–R7 observations, absence of unauthorized mutation, credential redaction and browser evidence in durable receipt; run feature verification on integrated tree.

### Acceptance Criteria

```gherkin
Scenario: AC1 — G94 starts after the G93 transition release (req: R1)
  Given task 1711 is verified and a release containing G93 has shipped
  When implementation is authorized
  Then the release tag and verification are recorded before work proceeds
Scenario: AC2 — Local API credentials are required by default (req: R2; R3)
  Given isolated project and gateway services and valid test credentials
  When the real API and browser exercise protected routes and live events
  Then missing credentials return 401 without mutation and authorized requests succeed within scope
Scenario: AC3 — Explicit warn mode remains local only (req: R2; R3)
  Given an isolated install explicitly selects warn
  When direct local and forwarded requests omit credentials
  Then only strictly local requests succeed and the warning is observable
Scenario: AC4 — Retired server auth keys fail config loading with upgrade guidance (req: R2; R3)
  Given synthetic retired keys in either raw config layer
  When isolated processes start
  Then startup fails with key paths, origin files and replacements without credential values
Scenario: AC5 — Retired environment settings fail with upgrade guidance (req: R2; R3)
  Given either retired environment variable is present
  When an isolated process starts
  Then startup fails with a replacement and no credential value
Scenario: AC6 — Fleet member authentication remains compatible (req: R2; R3)
  Given an isolated declared member with outbound authEnv
  When the real member transport sends a request
  Then the endpoint accepts the configured member credential
Scenario: AC7 — Shipped surfaces expose only unified server auth settings (req: R2; R3)
  Given the integrated build
  When the real browser and built contract surfaces are inspected
  Then the unified settings and migration guidance are available and obsolete options are removed
```

The isolated lane must retain a per-scenario receipt, redaction and mutation checks, browser screenshots, and the release prerequisite. Feature certification requires all scenarios and the feature verification gate.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use existing bun run a2a-two-install-e2e entry point and its isolated HOME/config/ports. Add G94 lane rather than a parallel harness. Exercise R1/R2 direct and gateway protected route reads/mutations with missing, scoped, local and operator credentials, warn/tunnel and public/liveness routes; real browser signs in, sees events and signs out direct and gateway. For R3/R4 boot with each retired key in each layer plus both env forms and mixed keys; assert refusal with paths/replacements and no synthetic credentials. R5 send real declared fleet-member request. R6 inspect built schema/templates/Board/snippets/help. R7 verify release tag and task 1711 proof. Evidence docs/reports/g94-auth-retirement-e2e-receipt.json, browser screenshots under .spur/run/. No live config or services. Preserve failure evidence; do not certify absent release/receipt or failed observation.

### Plan

- [ ] 1. Check 1711 receipt and G93 release evidence; stop if missing.
- [ ] 2. Extend isolated lane with R1–R5 actual service tests and R6 browser and built-surface checks; record per-scenario results, screenshots and redaction assertions.
- [ ] 3. Run bun run a2a-two-install-e2e, focused checks, bun run test-cf, bun run build and feature certification via spur feature check G94 --verify after task completion per lifecycle.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
