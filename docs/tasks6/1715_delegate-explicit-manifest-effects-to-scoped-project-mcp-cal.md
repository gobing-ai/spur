---
schema_version: 1
name: Delegate explicit manifest effects to scoped project MCP callers
status: todo
template: standard
created_at: 2026-12-24T02:32:48.067Z
updated_at: "2026-12-24T02:33:01.787Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 5

dependencies: ["1704"]
---

## 1715. Delegate explicit manifest effects to scoped project MCP callers

### Background

Feature R1–R4, R7, R8. Runtime manifest schema and hints `packages/app/src/services/mcp-manifest-tools.ts:47`, `packages/app/src/services/mcp-manifest-tools.ts:56`; current execution `apps/server/src/modules/mcp/index.ts:301`, blanket refusal `apps/server/src/modules/mcp/index.ts:471`, credential expiry `packages/app/src/services/caller-registry.ts:325`; merged child env `packages/app/src/workflow/actions/child-env.ts:17`. Schema mirror `apps/cli/schemas/mcp-tools.schema.json`. This task delivers direct project calls.

Execution prerequisite: G93 task 1704 (unified principal, expiry and general project restrictions), currently planned. Refresh file targets against its landed contract before implementation; G93 release/pairing is outside B94. Manual handoff. Contract: docs/design/embedded-mcp-server.md § Scoped manifest delegation; ADR-152 and proposed ADR-162 amendment. Whole sizing E13 D3 L3 C2 R2 = 23; split distinct manifest execution, gateway authorization and integrated proof boundaries. Auto planning selected.

### Requirements

- [ ] R1. Add optional read/write effect to version-1 runtime and JSON schema; absent effect never delegates scoped callers. Validate hint consistency per entry and keep valid siblings.
- [ ] R2. Use exact independent scope and applicable project restriction from the verified principal, reject missing scope/effect before spawn, keep operator and existing listener policies.
- [ ] R3. Resolve the manifest anew for each call and authorize the exact resolved object dispatched; revalidate credentials on requests.
- [ ] R4. Preserve typed fixed argv and bounds; blank configured active operator token env names, never inject inbound bearer, keep failure responses generic and sanitized.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Manifest authors explicitly declare a scoped authorization effect (req: R1)
  Given a trusted project manifest declares one read tool, one write tool and one legacy tool without an effect
  When Spur resolves the manifest
  Then read and write effects are available to the authorization policy
  And the legacy entry remains valid with no scoped delegation
  And its MCP behavior hints alone grant no access

Scenario: AC2 — Read and write scopes authorize delegated tools independently (req: R2)
  Given a delegated read tool and a delegated write tool
  When callers with read-only, write-only, both scopes, or only worker or a2a scopes call each tool by name
  Then each read call succeeds only for callers holding mcp:read
  And each write call succeeds only for callers holding mcp:write
  And every insufficient-scope call returns the existing forbidden_scope refusal before any subprocess starts

Scenario: AC3 — Unclassified tools remain unavailable to scoped callers (req: R1; R2)
  Given a legacy manifest tool with readOnlyHint true and no explicit effect
  When a caller holding both MCP scopes attempts to invoke it
  Then the call is refused before spawning a process
  And the authenticated operator can still invoke it using the existing policy

Scenario: AC4 — Invalid authorization declarations fail closed without hiding valid siblings (req: R1)
  Given a manifest has an unknown effect, a read effect paired with destructive or non-read-only hints, or a write effect paired with read-only hints
  When the resolver reads the manifest
  Then the invalid tool is withheld and a diagnostic names its entry and required correction
  And valid sibling tools remain discoverable and callable according to their effects

Scenario: AC5 — Every call rechecks the current manifest and credential (req: R3)
  Given a caller discovered a delegated read tool when its token was valid
  When the effect is removed or changed to write, or the credential is revoked or expires under the active credential model
  Then subsequent calls use the current manifest and current credential state
  And a now-unauthorized call is refused without execution or operator fallback

Scenario: AC6 — Authorized manifest calls retain bounded and typed execution (req: R4)
  Given an authorized manifest tool declares fixed command arguments and typed parameters
  When the caller sends valid input, then malformed or undeclared input, then invokes a timing-out or oversized-output fixture
  Then only valid input reaches the fixed argv executor in the selected project directory
  And invalid input is refused before spawning and timeout or output breaches produce bounded errors
  And no caller or configured operator credential is passed into the child environment or returned in errors
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Keep resolved effect distinct from descriptive annotations. Define one app-owned manifest effect/scope policy callable by gateway, use exact read/write scope, require project restriction using 1704. Reuse existing resolver and validated argv executor; ensure call identity and actual dispatch share one resolved manifest object rather than two lookups. Authenticated operator legacy paths and no-effect tools preserve existing behavior; invalid effects/contradictory hints reject only their entry. Existing env helper merges parent, so blank credential names rather than deleting. Never infer effect from hint or add per-tool registry ACL. Trusted executable semantics remain operator responsibility. Direct discovery filtering for delegated manifest entries follows same shared policy; gateway integration in next task. Integrated proof in final task.

### Plan

- [ ] 1. Verify 1704 has landed; inspect actual shared principal and caller token env names; map all manifest identity and dispatch callers.
- [ ] 2. Write failing schema/compatibility/scope/entry diagnostics and no-spawn tests; add effect field to Zod and mirrored JSON schema and retain resolver metadata.
- [ ] 3. Route direct manifest calls through shared policy on one resolution; preserve scope errors, direct discovery rules and existing operator/anonymous compatibility.
- [ ] 4. Add checks for manifest change, revoked/expired credentials, typed argv, timeout/output limits and synthetic token exclusion; run focused app and server workspace tests. Sync manifest contract docs/schema.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
