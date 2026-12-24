---
schema_version: 1
name: Prove scoped manifest MCP delegation end to end
status: todo
template: standard
created_at: 2026-12-24T02:32:48.072Z
updated_at: "2026-12-24T02:33:23.328Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 4

dependencies: ["1716"]
---

## 1717. Prove scoped manifest MCP delegation end to end

### Background

Feature R10 and integrated verification R1–R9. Existing actual HTTP direct, prefixed and root fixture `apps/server/tests/gateway-mcp-routing.test.ts:288`; manifest executor fixture `apps/server/tests/modules/mcp-module.test.ts:2045`; mirrored schema parity `packages/app/tests/services/mcp-manifest-tools.test.ts:289`. Use real HTTP and synthetic subprocess markers. No production or operator files.

Execution prerequisite: G93 task 1704 (unified principal, expiry and general project restrictions), currently planned. Refresh file targets against its landed contract before implementation; G93 release/pairing is outside B94. Manual handoff. Contract: docs/design/embedded-mcp-server.md § Scoped manifest delegation; ADR-152 and proposed ADR-162 amendment. Whole sizing E13 D3 L3 C2 R2 = 23; split distinct manifest execution, gateway authorization and integrated proof boundaries. Auto planning selected.

### Requirements

- [ ] R1. Extend existing isolated real HTTP gateway/project fixture with two projects, distinct namespaces, scoped and operator credentials and actual marker-file subprocesses. Verify R1–R7 and project binding before warm.
- [ ] R2. Verify R8/R9 with fixed argv/invalid inputs, timeout/output limit, no-spawn/side-effect markers, sanitized outcomes and no configured synthetic credential leak; record a repeatable per-scenario receipt.
- [ ] R3. Verify R10 and retained operator/built-in/workflow/schema behavior, update docs and opt-in migration guidance; run feature gate on integrated tree before certification.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Manifest authors explicitly declare a scoped authorization effect (req: R1)
  Given a trusted project manifest declares one read tool, one write tool and one legacy tool without an effect
  When Spur resolves the manifest
  Then read and write effects are available to the authorization policy
  And the legacy entry remains valid with no scoped delegation
  And its MCP behavior hints alone grant no access

Scenario: AC2 — Read and write scopes authorize delegated tools independently (req: R1)
  Given a delegated read tool and a delegated write tool
  When callers with read-only, write-only, both scopes, or only worker or a2a scopes call each tool by name
  Then each read call succeeds only for callers holding mcp:read
  And each write call succeeds only for callers holding mcp:write
  And every insufficient-scope call returns the existing forbidden_scope refusal before any subprocess starts

Scenario: AC3 — Unclassified tools remain unavailable to scoped callers (req: R1)
  Given a legacy manifest tool with readOnlyHint true and no explicit effect
  When a caller holding both MCP scopes attempts to invoke it
  Then the call is refused before spawning a process
  And the authenticated operator can still invoke it using the existing policy

Scenario: AC4 — Invalid authorization declarations fail closed without hiding valid siblings (req: R1)
  Given a manifest has an unknown effect, a read effect paired with destructive or non-read-only hints, or a write effect paired with read-only hints
  When the resolver reads the manifest
  Then the invalid tool is withheld and a diagnostic names its entry and required correction
  And valid sibling tools remain discoverable and callable according to their effects

Scenario: AC5 — Manifest discovery reflects caller permissions on both MCP entry points (req: R1)
  Given a read-scoped caller and a caller holding both MCP scopes
  When each lists tools at the project or root gateway MCP endpoint
  Then the read-scoped caller sees delegated read manifest tools only
  And the caller holding both scopes sees delegated read and write manifest tools
  And a caller without mcp:read cannot discover delegated manifest tools
  And the operator retains the full valid catalog and existing built-in and workflow discovery semantics

Scenario: AC6 — Gateway calls preserve caller identity and target restrictions (req: R1)
  Given equivalent delegated tools are exposed under unique namespaces by two distinct projects and a scoped caller has an applicable restriction to one project
  When the caller invokes the permitted project and then the forbidden project through the gateway
  Then the permitted call forwards the original bearer and is revalidated upstream
  And the forbidden project is refused before warming or spawning any process
  And caller-supplied actor metadata cannot replace the verified principal

Scenario: AC7 — Every call rechecks the current manifest and credential (req: R1)
  Given a caller discovered a delegated read tool when its token was valid
  When the effect is removed or changed to write, or the credential is revoked or expires under the active credential model
  Then subsequent calls use the current manifest and current credential state
  And a now-unauthorized call is refused without execution or operator fallback

Scenario: AC8 — Authorized manifest calls retain bounded and typed execution (req: R2)
  Given an authorized manifest tool declares fixed command arguments and typed parameters
  When the caller sends valid input, then malformed or undeclared input, then invokes a timing-out or oversized-output fixture
  Then only valid input reaches the fixed argv executor in the selected project directory
  And invalid input is refused before spawning and timeout or output breaches produce bounded errors
  And no caller or configured operator credential is passed into the child environment or returned in errors

Scenario: AC9 — Audit records identify scoped manifest authorization outcomes (req: R2)
  Given a verified caller invokes one permitted manifest tool and one forbidden manifest tool on a project
  When the calls complete
  Then the existing MCP and authorization events identify the actual caller, target project, tool and outcome
  And the refusal has a stable reason such as forbidden_scope
  And no bearer, argument values or raw child error output are persisted in audit events

Scenario: AC10 — Existing MCP consumers remain compatible during opt-in migration (req: R3)
  Given an unchanged version 1 manifest and the existing built-in and workflow tools
  When an operator upgrades Spur and explicitly opts in one reviewed manifest entry
  Then unchanged operator-facing tool names, schemas and supported calls remain compatible
  And only the opted-in tool becomes accessible to a matching scoped caller
  And the migration guide explains read and write scope behavior, default refusal and trusted-executable assumptions
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend the existing real HTTP gateway fixture rather than new product tooling. Two temporary project namespaces and registry, loopback ephemeral listeners, synthetic credentials, cold-gateway warm counters and actual marker executables. Exercise direct, gateway root and prefixed routes for permission matrix (read/write/both/none/operator), no-effect and contradictory entry, scope/project denial before side effects or warming, caller identity and reclassification/revocation/expiry. Verify schema compatibility and bounded failures; inspect child env, responses and events for synthetic credentials; no actual operator token or environment store. Use focused server/app fixture commands, register subprocess lane per policy if necessary. Produce sanitized `docs/reports/b94-manifest-mcp-e2e-receipt.json` with R1–R10 observations and failing evidence; feature check --verify only after tasks complete. No browser interaction requested by B94.

### Plan

- [ ] 1. After dependency tasks and 1704 verification, implement failing isolated integrated assertions and actual marker executable fixture.
- [ ] 2. Run from apps/server `bun test tests/gateway-mcp-routing.test.ts tests/modules/mcp-module.test.ts` and packages/app `bun test tests/services/mcp-manifest-tools.test.ts`; include subprocess lane if required; exercise bound project, revocation and expiry, manifest change and all permission cases.
- [ ] 3. Check sanitized receipts, no unauthorized warm/spawn and legacy compatibility; update migration guidance and schema docs; preserve failure evidence.
- [ ] 4. Run task gate then feature certification via `spur feature check B94 --verify` after task completion, recording actual fixture/receipt path.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
