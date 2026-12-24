---
schema_version: 1
name: Retire legacy server auth configuration and migrate shipped surfaces
status: todo
template: standard
created_at: 2026-12-24T01:38:50.537Z
updated_at: "2026-12-24T01:39:40.486Z"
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

### Requirements

- [ ] R1. Refuse all five retired server keys in either raw config layer before parsing or merging, aggregating file/key/replacement diagnostics without values.
- [ ] R2. Reject presence of both retired environment variables, including empty values, with migration guidance that omits values.
- [ ] R3. Preserve outbound fleet member authEnv semantics through configuration and real authentication.
- [ ] R4. Remove legacy schema, runtime compatibility branches, DTO, Board, snippets, templates and maintained help offerings; retain migration instructions.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Retired server auth keys fail config loading with upgrade guidance (req: R1)
  Given either raw config layer contains retired server auth keys
  When Spur loads it
  Then it refuses with all key paths, file names and replacements and no values
Scenario: AC2 — Retired environment settings fail with upgrade guidance (req: R2)
  Given a retired env variable is present including an empty value
  When Spur loads configuration
  Then it refuses and names the replacement without values
Scenario: AC3 — Fleet member authentication remains compatible (req: R3)
  Given a member uses its outbound authEnv
  When it authenticates to its configured endpoint
  Then the credential remains usable
Scenario: AC4 — Shipped surfaces expose only unified server auth settings (req: R4)
  Given the G94 build
  When an operator inspects the maintained settings and integration surfaces
  Then unified auth options are offered and the retired ones appear only in migration guidance
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing loader raw-layer validation seam and G93 shared authenticator; remove old server options from every consumer in the same change. Refusal is deliberate because silent stripping and automatic rewrite would risk changed access or ambiguous token selection. Use server.auth.tokenEnv for retired authEnv, credentialed access for retired flags, explicit local-only warn for local API compatibility. No host config writes. Tests use synthetic configs in temporary homes; reproduce retired-key load failures before implementation. G94 integrated proof is owned by the final task under the existing a2a-two-install-e2e lane.

### Plan

- [ ] 1. Verify release prerequisite; enumerate all references after G93 lands; record implementation file targets.
- [ ] 2. Add failing raw-layer/env and fleet compatibility checks, implement loader rejection before parsing, remove legacy schema/env mapping.
- [ ] 3. Delete legacy guard/gateway/server branches and update integration DTO, Board, templates, snippets, docs and generated schema together.
- [ ] 4. Run focused config, server and Board tests plus build, then leave the actual service/browser proof for the dependent integrated task.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
