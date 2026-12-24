---
schema_version: 1
name: Enforce scoped manifest discovery and routing at the MCP gateway
status: todo
template: standard
created_at: 2026-12-24T02:32:48.071Z
updated_at: "2026-12-24T02:33:22.660Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 4

dependencies: ["1715"]
---

## 1716. Enforce scoped manifest discovery and routing at the MCP gateway

### Background

Feature R5, R6, R9. Gateway verified principal and bearer context `apps/server/src/gateway.ts:136`, gateway request meta/listTools `packages/app/src/services/project-gateway.ts:103`, `packages/app/src/services/project-gateway.ts:1417`; route authorization before warm `packages/app/src/services/project-gateway.ts:1279`, bearer forwarding `packages/app/src/services/project-gateway.ts:1296`; existing call outcome `apps/server/src/modules/mcp/index.ts:437`. The direct dispatcher is delivered by prior task.

Execution prerequisite: G93 task 1704 (unified principal, expiry and general project restrictions), currently planned. Refresh file targets against its landed contract before implementation; G93 release/pairing is outside B94. Manual handoff. Contract: docs/design/embedded-mcp-server.md § Scoped manifest delegation; ADR-152 and proposed ADR-162 amendment. Whole sizing E13 D3 L3 C2 R2 = 23; split distinct manifest execution, gateway authorization and integrated proof boundaries. Auto planning selected.

### Requirements

- [ ] R1. Retain resolved internal origin/effect metadata in local gateway route inventory, and use verified caller scope/project context to filter manifest discovery consistently with the direct project endpoint.
- [ ] R2. Authorize manifest call target, exact effect and applicable project restriction before ensureUpstream or forwarding; preserve original caller bearer for upstream revalidation, forbid fallback and spoofed identity.
- [ ] R3. Preserve existing namespaces/collisions, built-in/workflow/resource discovery and operator compatibility; emit stable sanitized forbidden_scope and project refusal with exactly one authoritative attempt and caller attribution.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Manifest discovery reflects caller permissions on both MCP entry points (req: R1; R3)
  Given a read-scoped caller and a caller holding both MCP scopes
  When each lists tools at the project or root gateway MCP endpoint
  Then the read-scoped caller sees delegated read manifest tools only
  And the caller holding both scopes sees delegated read and write manifest tools
  And a caller without mcp:read cannot discover delegated manifest tools
  And the operator retains the full valid catalog and existing built-in and workflow discovery semantics

Scenario: AC2 — Gateway calls preserve caller identity and target restrictions (req: R2)
  Given equivalent delegated tools are exposed under unique namespaces by two distinct projects and a scoped caller has an applicable restriction to one project
  When the caller invokes the permitted project and then the forbidden project through the gateway
  Then the permitted call forwards the original bearer and is revalidated upstream
  And the forbidden project is refused before warming or spawning any process
  And caller-supplied actor metadata cannot replace the verified principal

Scenario: AC3 — Audit records identify scoped manifest authorization outcomes (req: R3)
  Given a verified caller invokes one permitted manifest tool and one forbidden manifest tool on a project
  When the calls complete
  Then the existing MCP and authorization events identify the actual caller, target project, tool and outcome
  And the refusal has a stable reason such as forbidden_scope
  And no bearer, argument values or raw child error output are persisted in audit events
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the first task shared effect policy and G93 principal contract, extend gateway internal registry metadata to carry verified principal/scopes and route origin/effect (do not authorize from public annotations or request headers). Evaluate existing resolved project restrictions before warming and original caller bearer forward; project dispatcher revalidates current manifest, including changed effect. Keep root built-in selector, legacy operator rewrite, namespace collisions and resources unchanged. Avoid duplicate event counting when upstream records the attempt, and ensure pre-warm refusals carry sanitized stable reason and actual caller. Direct and gateway list behavior use same manifest policy; write-only may call known tool. Use existing route fixtures and actual HTTP E2E in last task.

### Plan

- [ ] 1. Read 1704 and direct-task final contracts, identify route inventory, listing and call sites.
- [ ] 2. Create failing tests for scoped catalog matrix, wrong project, wrong scope and undeclared effect with warm/executor counters; update shared gateway registry context and inventory metadata.
- [ ] 3. Apply policy before ensureUpstream, carry original scoped bearer unchanged, preserve route resolution and sanitized refusal propagation/audit.
- [ ] 4. Run gateway routing, project MCP, protocol and existing catalog tests; update owning gateway/MCP contracts.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
