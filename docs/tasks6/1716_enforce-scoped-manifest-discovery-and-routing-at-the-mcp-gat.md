---
schema_version: 1
name: Enforce scoped manifest discovery and routing at the MCP gateway
status: done
template: standard
created_at: 2026-12-24T02:32:48.071Z
updated_at: "2026-12-24T22:29:53.060Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 4

dependencies: ["1715"]
done_forced: "false"
done_reason: unforced close
---

## 1716. Enforce scoped manifest discovery and routing at the MCP gateway

### Background

Feature R5, R6, R9. Gateway verified principal and bearer context `apps/server/src/gateway.ts:136`, gateway request meta/listTools `packages/app/src/services/project-gateway.ts:103`, `packages/app/src/services/project-gateway.ts:1417`; route authorization before warm `packages/app/src/services/project-gateway.ts:1279`, bearer forwarding `packages/app/src/services/project-gateway.ts:1296`; existing call outcome `apps/server/src/modules/mcp/index.ts:437`. The direct dispatcher is delivered by prior task.

Execution prerequisite: G93 task 1704 (unified principal, expiry and general project restrictions), currently planned. Refresh file targets against its landed contract before implementation; G93 release/pairing is outside B94. Manual handoff. Contract: docs/design/embedded-mcp-server.md § Scoped manifest delegation; ADR-152 and proposed ADR-162 amendment. Whole sizing E13 D3 L3 C2 R2 = 23; split distinct manifest execution, gateway authorization and integrated proof boundaries. Auto planning selected.

**Refine corrections (2026-12-23)**

- Gateway root consumes verified principal but `GatewayMcpRegistry.listTools()` and route inventory currently have no caller/effect input (`packages/app/src/services/project-gateway.ts:103`, `:1417`). Preserve public descriptor shape while passing principal and origin/effect internally.
- Root gateway converts upstream JSON-RPC errors into ordinary errors (`packages/app/src/services/project-gateway.ts:1373`); the server wire adapter then uses its generic 500. Preserve recognized scope/project refusals as typed 403 with a stable safe reason. Retain separate gateway counters and one authoritative tool event.
- Prefixed MCP is an exposure-checked proxy today (`packages/app/src/services/project-gateway.ts:1639`), not the root manifest router. Consume 1704 project binding before warming for that hop, and let the upstream 1715 exact-tool guard remain definitive without inventing a second MCP parser. Await 1704 and 1715.

### Requirements

- [x] R1. Keep resolved internal origin/effect metadata in root route inventory and filter scoped manifest discovery using the verified caller and project restriction. Preserve operator and other tool/resource listing behavior.
- [x] R2. Enforce target-project binding before gateway warming or forwarding. On root manifest calls also enforce exact effect/scope before warming; forward the original scoped bearer to the project for revalidation and never substitute operator identity. Prefixed proxy preserves project binding before warm and downstream exact-tool authorization before spawn.
- [x] R3. Preserve existing namespaces/collisions, built-in/workflow behavior and operator compatibility. Return stable sanitized scope/project refusals through the MCP protocol and record one authoritative tool attempt with verified caller attribution.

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
  And a forbidden project is refused before warming on both root and project-prefixed ingress, and root manifest scope denial never warms or spawns
  And caller-supplied actor metadata cannot replace the verified principal

Scenario: AC3 — Audit records identify scoped manifest authorization outcomes (req: R3)
  Given a verified caller invokes one permitted manifest tool and one forbidden manifest tool on a project
  When the calls complete
  Then the existing MCP and authorization events identify the actual caller, target project, tool and outcome
  And the refusal remains HTTP 403 rather than an internal error, with the stable forbidden_scope audit classification where applicable
  And no bearer, argument values or raw child error output are persisted in audit events
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T03:13:20.309Z

Closed: root manifest policy is enforced before warming; the existing prefixed proxy relies on 1704 for target restrictions before warm and 1715 for exact effect checks before execution. Upstream refusal remains authoritative when it processed the request.

### Design

- Use task 1715's resolved manifest policy and 1704's verified principal and canonical project binding. Extend internal `GatewayMcpRequestMeta` / `McpGatewayRegistry.listTools(meta)` structurally in `packages/app/src/services/project-gateway.ts` and use the existing adapter at `apps/server/src/gateway.ts:136` and protocol dispatch. Route inventory retains per-entry origin and resolved effect internally; public descriptors remain the existing shape. Preserve namespace collision withholding and built-in selector precedence. Scoped root discovery requires `mcp:read` for manifest entries and returns only permitted manifest descriptors, honoring target project restriction. No changes to operator catalogs, built-in/workflow listing or resource policy. A write-only principal may call a known allowed write tool without discovery.
- Root `routeTool` evaluates the selected project and manifest effect before `ensureUpstream`, with no operator cache/fallback when a scoped bearer is missing. Forward that bearer upstream for fresh G93 principal and 1715 exact manifest authorization; if the manifest changed since route discovery, upstream refusal wins. On `/<prefix>/mcp`, retain the existing proxy, ensuring the gateway invokes 1704’s shared verified-project check before warming even if 1704 only delivered the reusable check; let 1715's upstream dispatcher reject an effect/scope mismatch before spawn. No duplicate JSON-RPC parsers or generalized raw proxy behavior change. Test root denial with neither warm nor spawn; wrong project never warms via either ingress.
- Carry typed safe scope/project denial from app routing through the existing server MCP error adapter to HTTP 403/JSON-RPC refusal, including recognized upstream scope denial; use stable wire and `forbidden_scope` audit classifications, not untrusted message text or new public protocol codes. Generic unknown failures remain generic; no raw upstream stderr, bearer or args in response/ledger. Direct/upstream records the authoritative attempt when it handled one; pre-warm denials use the gateway's existing `onMcpCallFailed` owner with the verified caller rather than actor header. Keep aggregate metrics separate; do not emit a duplicate per-tool row. Hand route classifications/counters to 1717.

### Plan

- [x] 1. Verify 1704's received project identity/bearer contract and 1715's policy/wire refusal. Trace root and prefixed paths separately through `apps/server/src/gateway.ts` and the app gateway.
- [x] 2. Add failing tests in `apps/server/tests/gateway-mcp-routing.test.ts` for per-principal root catalogs, namespace collisions, wrong target/scope/no effect, identity/credential forwarding, pre-warm counters and upstream typed 403 preservation. Test prefix-denied project neither warms nor forwards and prefix effect denial never spawns.
- [x] 3. Propagate verified request context and internal route metadata, apply shared policy before root warm, sanitize refusal mapping and ensure authoritative audit belongs to exactly one hop. Retain operator and other tool/resource policy.
- [x] 4. Run focused gateway/project MCP and existing catalog/protocol tests and the task gate. Update the owned gateway and MCP contract references and hand the evidence hooks to 1717.

### Solution

Goal: enforce scoped manifest discovery, target binding and exact effect/scope authorization at the gateway root and project-prefixed MCP ingress with sanitized HTTP 403 refusals and one authoritative audit attempt. Non-goals: project-side manifest execution policy (1715), integrated end-to-end receipt (1717), new public protocol codes or descriptor fields, and duplicate JSON-RPC parsing on the prefixed proxy. ACs addressed: AC1, AC2, AC3 (R1–R3).

| Changed file | What changed and why |
| --- | --- |
| `packages/app/src/services/project-gateway.ts:141` | Root route inventory retains internal `origin`/`effect` metadata while public descriptors are stripped to the existing shape. |
| `packages/app/src/services/project-gateway.ts:1511-1520` | `mcpRoutes` records workflow vs manifest origin and resolved manifest effect per route tool. |
| `packages/app/src/services/project-gateway.ts:1575-1630` | Shared manifest-policy helpers normalize verified principal scopes, format safe denial text, filter root manifest discovery (requiring `mcp:read`), project public descriptors and resolve verified audit attribution. |
| `packages/app/src/services/project-gateway.ts:1759-1765` | Root `routeTool` evaluates `authorizeManifestTool` for the selected project and manifest effect before any exposure check or `ensureUpstream` warm. |
| `packages/app/src/services/project-gateway.ts:1876-1898` | Recognized upstream HTTP 403 scope/project refusals are preserved as typed 403 refusals with redacted safe detail and `upstream-refused` classification. |
| `packages/app/src/services/project-gateway.ts:1955-1965` | Root `tools/list` filters scoped manifest entries by caller scope and project restriction while preserving operator, built-in and workflow listing semantics. |
| `packages/app/src/services/project-gateway.ts:2003` | Pre-warm denials reach `onMcpCallFailed` with the verified caller id instead of caller-supplied actor metadata. |
| `packages/app/src/services/project-gateway.ts:2344-2374` | Prefixed `/mcp` verifies a resolvable caller's project binding before warming or forwarding; refusal returns 403 FORBIDDEN with `X-Spur-Mcp-Error: forbidden` and a rejected-request event. |
| `apps/cli/src/system-event-ledger.ts:127` | `forbidden_scope` is a refusal audit reason so gateway pre-warm denials persist outcome `refused`. |
| `apps/server/tests/gateway-mcp-routing.test.ts:512` | Adds root manifest catalog coverage for read/write/both/no-read/operator callers and public descriptor shape. |
| `apps/server/tests/gateway-mcp-routing.test.ts:576` | Adds root pre-warm denial, caller-bearer forwarding, spoofed-actor rejection, upstream 403 preservation and single-attempt audit checks. |
| `apps/server/tests/gateway-mcp-routing.test.ts:683` | Adds project-limited forbidden-target refusal before warm on root and prefixed ingress with prefix request classification. |
| `apps/server/tests/gateway-mcp-routing.test.ts:789` | Adds prefixed effect-denial no-spawn and root denial no-warm checks against the real MCP adapter. |
| `apps/cli/tests/gateway-mcp-ledger.test.ts:29-42` | Pins `forbidden_scope` gateway ledger rows as outcome `refused` with stable `errorCode`. |

Steps deliberately skipped: full project gate / `spur self exec check` was not run inside implement (the pipeline `gate` state owns it). Focused verification was the changed-path typechecks (`@gobing-ai/spur-app`, `@gobing-ai/spur-server`, `@gobing-ai/spur`), the gateway/manifest test files, and `spur task gate 1716 light`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/project-gateway.ts:141, packages/app/src/services/project-gateway.ts:1512, packages/app/src/services/project-gateway.ts:1600, packages/app/src/services/project-gateway.ts:1956 |
| R2 | MET | packages/app/src/services/project-gateway.ts:1745, packages/app/src/services/project-gateway.ts:1758, packages/app/src/services/project-gateway.ts:2344 |
| R3 | MET | packages/app/src/services/project-gateway.ts:1876, packages/app/src/services/project-gateway.ts:2003, apps/cli/src/system-event-ledger.ts:127 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/exposure-policy.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/mcp-e2e.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/a2a/continuation-production.test.ts tests/modules/a2a/routes.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/spur-op-targeting.test.ts tests/modules/a2a/worker-routes.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/protocol.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/settings/status-parity.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/operation-parity.heavy.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/exposure-policy.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/mcp-e2e.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/a2a/continuation-production.test.ts tests/modules/a2a/routes.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/spur-op-targeting.test.ts tests/modules/a2a/worker-routes.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/protocol.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/settings/status-parity.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/operation-parity.heavy.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| AC3 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/exposure-policy.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/mcp-e2e.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/a2a/continuation-production.test.ts tests/modules/a2a/routes.test.ts tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/spur-op-targeting.test.ts tests/modules/a2a/worker-routes.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/mcp-module.test.ts tests/modules/mcp/protocol.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/settings/status-parity.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/operation-parity.heavy.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/gateway-mcp-ledger.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts tests/system-event-ledger.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-24T21:58:12.544Z todo → wip (system)
- 2026-12-24T22:29:52.559Z wip → testing (system)
- 2026-12-24T22:29:53.050Z testing → done (system)

