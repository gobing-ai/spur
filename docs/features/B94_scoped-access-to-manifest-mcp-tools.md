---
schema_version: 1
id: "B94"
name: "Scoped access to manifest MCP tools"
status: done
priority: P2
tags: []
created_at: "2026-12-24T01:17:40.000Z"
updated_at: "2026-12-25T00:34:11.974Z"
---

# B94: Scoped access to manifest MCP tools

## Goal

Allow agents using scoped caller credentials to discover and execute explicitly delegated project-owned manifest MCP tools with the existing `mcp:read` and `mcp:write` scopes. Operators can enable delegation per tool, retaining least-privilege access without distributing the shared operator credential. Existing unclassified manifest tools remain operator-only for scoped access.

## Scope

**In scope**

- An explicit, optional authorization effect on each entry in the operator-trusted `plugins/<namespace>/mcp-tools.yaml`. Proposed contract: `effect: read | write`; absence means no scoped delegation. MCP behavior annotations remain descriptive; they cannot grant access by themselves. Reject invalid effects and contradictions with the declared read-only/destructive hints at manifest validation, with an actionable exposure diagnostic.
- Reuse the existing caller scopes independently: `read` requires `mcp:read`, `write` requires `mcp:write`. The declared effect and the authenticated principal are checked on each call before spawning a process. A `worker` or `a2a:send` grant conveys no manifest access. The existing operator and anonymous compatibility policies remain subject to their own listener authorization rules.
- Manifest discovery matches scoped call eligibility on direct project `/mcp` and gateway root `/mcp`. Keep the direct endpoint’s existing `mcp:read` discovery prerequisite and require `mcp:read` to see delegated manifest tools at the root gateway. A caller holding only `mcp:write` may call a known authorized write tool without needing discovery. Keep built-in and workflow tool policies, namespace collision handling and existing resource discovery intact.
- Route to the resolved project, enforce any applicable project restriction, and forward the caller's original credential for upstream revalidation. Authorization is determined from the current resolved manifest rather than cached discovery, caller arguments or actor headers; denied calls never spawn, warm an unauthorized project or fall back to operator credentials.
- Keep the existing fixed argv execution, typed parameter validation, per-project working directory, timeout and stdout limits, bounded error handling, and credential exclusion from child environment and audit output. Apply the active server credential model (legacy MCP token now, unified token when G93 lands). The manifest author must review executable behavior and all parameter variants before declaring an effect. Existing scope refusal semantics and structured audit events identify caller, tool, project, decision and reason without request values or credentials.
- Document the additive manifest contract, migration/opt-in procedure, permission examples and trust assumptions. Validate with an isolated project/gateway fixture using actual MCP requests, executable marker files for side-effect checks and synthetic credentials.

- Implementation depends on G93 task 1704 (unified caller principal, expiry and project restrictions); G93 release completion is not required. Verify the shared principal contract before B94 execution.

**Out of scope**

- New credential scopes, credential issuance/rotation changes, pairing, unified API auth or project binding implementation (G93 owns these). Consume existing principal restrictions when available.
- Per-caller tool allowlists, grants finer than existing scopes, new manifest tools, built-in/workflow authorization redesign, or a new MCP transport.
- Sandboxing or automatic inference of arbitrary CLI behavior. Local manifests and their executable targets remain operator-trusted under ADR-152. Delegation does not isolate arbitrary same-user programs from filesystem or network access.
- Automatic migration of existing manifests to a delegated effect, including `sp_plugin_smoke`; each tool requires deliberate operator review.

## Acceptance Criteria

```gherkin
Feature: Scoped access to manifest MCP tools

  @core
  Scenario: R1 — Manifest authors explicitly declare a scoped authorization effect
    # covers: I1
    Given a trusted project manifest declares one read tool, one write tool and one legacy tool without an effect
    When Spur resolves the manifest
    Then read and write effects are available to the authorization policy
    And the legacy entry remains valid with no scoped delegation
    And its MCP behavior hints alone grant no access

  @core
  Scenario: R2 — Read and write scopes authorize delegated tools independently
    # covers: I2
    Given a delegated read tool and a delegated write tool
    When callers with read-only, write-only, both scopes, or only worker or a2a scopes call each tool by name
    Then each read call succeeds only for callers holding mcp:read
    And each write call succeeds only for callers holding mcp:write
    And every insufficient-scope call returns the existing forbidden_scope refusal before any subprocess starts

  @core
  Scenario: R3 — Unclassified tools remain unavailable to scoped callers
    # covers: I3
    Given a legacy manifest tool with readOnlyHint true and no explicit effect
    When a caller holding both MCP scopes attempts to invoke it
    Then the call is refused before spawning a process
    And the authenticated operator can still invoke it using the existing policy

  @core
  Scenario: R4 — Invalid authorization declarations fail closed without hiding valid siblings
    # covers: I4
    Given a manifest has an unknown effect, a read effect paired with destructive or non-read-only hints, or a write effect paired with read-only hints
    When the resolver reads the manifest
    Then the invalid tool is withheld and a diagnostic names its entry and required correction
    And valid sibling tools remain discoverable and callable according to their effects

  @core
  Scenario: R5 — Manifest discovery reflects caller permissions on both MCP entry points
    # covers: I5
    Given a read-scoped caller and a caller holding both MCP scopes
    When each lists tools at the project or root gateway MCP endpoint
    Then the read-scoped caller sees delegated read manifest tools only
    And the caller holding both scopes sees delegated read and write manifest tools
    And a caller without mcp:read cannot discover delegated manifest tools
    And the operator retains the full valid catalog and existing built-in and workflow discovery semantics

  @core
  Scenario: R6 — Gateway calls preserve caller identity and target restrictions
    # covers: I6, I11
    Given equivalent delegated tools are exposed under unique namespaces by two distinct projects and a scoped caller has an applicable restriction to one project
    When the caller invokes the permitted project and then the forbidden project through the gateway
    Then the permitted call forwards the original bearer and is revalidated upstream
    And the forbidden project is refused before warming or spawning any process
    And caller-supplied actor metadata cannot replace the verified principal

  @core
  Scenario: R7 — Every call rechecks the current manifest and credential
    # covers: I7
    Given a caller discovered a delegated read tool when its token was valid
    When the effect is removed or changed to write, or the credential is revoked or expires under the active credential model
    Then subsequent calls use the current manifest and current credential state
    And a now-unauthorized call is refused without execution or operator fallback

  @core
  Scenario: R8 — Authorized manifest calls retain bounded and typed execution
    # covers: I8, I11
    Given an authorized manifest tool declares fixed command arguments and typed parameters
    When the caller sends valid input, then malformed or undeclared input, then invokes a timing-out or oversized-output fixture
    Then only valid input reaches the fixed argv executor in the selected project directory
    And invalid input is refused before spawning and timeout or output breaches produce bounded errors
    And no caller or configured operator credential is passed into the child environment or returned in errors

  @core
  Scenario: R9 — Audit records identify scoped manifest authorization outcomes
    # covers: I9, I11
    Given a verified caller invokes one permitted manifest tool and one forbidden manifest tool on a project
    When the calls complete
    Then the existing MCP and authorization events identify the actual caller, target project, tool and outcome
    And the refusal has a stable reason such as forbidden_scope
    And no bearer, argument values or raw child error output are persisted in audit events

  @core
  Scenario: R10 — Existing MCP consumers remain compatible during opt-in migration
    # covers: I10
    Given an unchanged version 1 manifest and the existing built-in and workflow tools
    When an operator upgrades Spur and explicitly opts in one reviewed manifest entry
    Then unchanged operator-facing tool names, schemas and supported calls remain compatible
    And only the opted-in tool becomes accessible to a matching scoped caller
    And the migration guide explains read and write scope behavior, default refusal and trusted-executable assumptions
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1716 | Enforce scoped manifest discovery and routing at the MCP gateway | done |
| 1715 | Delegate explicit manifest effects to scoped project MCP callers | done |
| 1717 | Prove scoped manifest MCP delegation end to end | done |
<!-- END AUTO-GENERATED -->

## Notes

### Current behavior and rationale

- `packages/app/src/services/mcp-manifest-tools.ts:47` defines required MCP behavior hints; the tool schema at line 56 accepts fixed commands and typed arguments but has no authorization effect. The existing `plugins/sp/mcp-tools.yaml` demonstrates why `readOnlyHint` alone must not silently grant a new permission.
- `apps/server/src/modules/mcp/index.ts:394` derives manifest access from the hint for telemetry; line 471 refuses every scoped manifest call. The shared dispatcher already measures authorization refusals before execution. `callManifestTool` at line 301 validates argv, sets child environment, and bounds execution. Extend this seam, including the resolved tool identity, rather than adding a second execution path.
- `packages/app/src/services/caller-registry.ts:85` checks independent scopes. `packages/app/src/services/project-gateway.ts:1296` already identifies scoped callers and forwards their bearer upstream. The root gateway discovery catalog currently has no principal parameter (line 1417); apply a consistent manifest-only visibility policy while retaining its collision and routing rules.
- [ADR-152](../00_ADR.md) defines the trusted project-local manifest execution boundary; [unified MCP/A2A orchestration](../design/unified-mcp-a2a-orchestration.md) records the current blanket denial of scoped manifest tools. B94 proposes a narrow amendment to that denial. [G93](G93_unified-spur-auth-and-machine-pairing.md) owns the unified auth model and broader project bindings; B94 can use existing scopes and should remain compatible with G93 when it ships. The applicable project binding and expiry scenarios must be exercised against the credential model available at integration.

### Proposed permission contract

| Principal | Effect absent | `effect: read` | `effect: write` |
| --- | --- | --- | --- |
| Verified operator | Existing behavior | Allow | Allow |
| `mcp:read` only | Deny | Allow | Deny |
| `mcp:write` only | Deny | Deny | Allow |
| Both MCP scopes | Deny | Allow | Allow |
| Scoped caller without either MCP scope | Deny | Deny | Deny |

A scope is necessary and other applicable project/principal restrictions still apply. Manifest discovery additionally requires `mcp:read`. Anonymous access follows its existing listener policy. A tool whose command can mutate state for any permitted argument is a write tool. An explicit read declaration means the trusted author attests that all allowed arguments are read-only; the server enforces the grant, not the subprocess's actual filesystem/network effects. Invalid effects or inconsistent read/write hints are configuration errors, not implicit privileges. A removed effect revokes scoped access immediately for subsequent requests. This is a proposed additive version-1 manifest field pending design confirmation. Automatically treating `readOnlyHint` as authority would silently enable existing tools; per-tool grants in the credential registry would increase credential lifecycle complexity beyond the requested scope.

### Planned verification

Use the existing `packages/app/tests/services/mcp-manifest-tools.test.ts`, `apps/server/tests/modules/mcp-module.test.ts`, and `apps/server/tests/gateway-mcp-routing.test.ts` fixtures. Include a real HTTP MCP integration run through direct and root gateway endpoints with synthetic read/write/undeclared tools, scoped credentials and marker-file subprocesses: compare the permission matrix, verify denied calls never invoke the executor, reclassify a tool and revoke a credential between requests, inspect credential exclusion and bounded failures, and capture sanitized call and routing observations in a repeatable receipt before feature certification. Include project binding and expiry checks when the applicable G93 capabilities are available. No production config, real bearer or new tool is required. Exact test command, receipt location, and sequencing are finalized during decomposition.

## History

- 2026-12-25T00:34:09.573Z backlog → active (system)
- 2026-12-25T00:34:11.325Z active → verifying (system)
- 2026-12-25T00:34:11.974Z verifying → done (system)

