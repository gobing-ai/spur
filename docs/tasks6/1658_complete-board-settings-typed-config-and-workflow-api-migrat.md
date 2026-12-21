---
schema_version: 1
name: Complete Board Settings typed config and workflow API migration
status: done
template: feature-impl
created_at: 2026-12-21T18:44:57.490Z
updated_at: "2026-12-21T19:06:32.905Z"
feature_id: A862

tags: ["settings", "contract"]
done_forced: "false"
done_reason: unforced close
---

## 1658. Complete Board Settings typed config and workflow API migration

### Background

A86 delivered six Settings tabs but explicitly deferred the two legacy Hono config/workflow GET handlers. Both response schemas already exist in fleet.ts; neither is composed into the root contract. ConfigView and WorkflowsView currently cast HTTP JSON. ADR-005 requires compile-time binding across transport and client. A861 and A86 are completed; this independent task closes the deferred architectural gap.

### Requirements

- [x] R1. Compose the existing config and workflow read contracts and bind canonical routes via implement(contract); expose both in generated OpenAPI.
- [x] R2. Switch ConfigView and WorkflowsView to the typed OpenAPILink client, preserving loading, reload, errors and rendering.
- [x] R3. Extract collection logic into app owners and serve canonical routes and legacy aliases from the same readers, preserving payloads, config redaction, workflow resolution and empty/error semantics.
- [x] R4. Verify schema and HTTP alias parity, no-context and seeded data, raw YAML/Mermaid/MCP metadata and the existing heavy browser flow.

### Acceptance Criteria

- [x] AC1 — Config and workflow reads use the composed oRPC contract (req: R1)
- [x] AC2 — Settings Config and Workflows use the typed client (req: R2)
- [x] AC3 — Existing read behavior and aliases remain compatible (req: R3)
- [x] AC4 — Typed migration is verified through the API and browser (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Reuse configFilesResponseSchema and projectWorkflowsResponseSchema in packages/contracts/src/fleet.ts. Compose existing configsContract and workflowsContract into the root contract, keeping canonical route paths.
- Bind typed procedures in the server Settings module or focused readers consistent with its ownership. Raw Hono aliases /api/configs and /api/workflows delegate to the same reader functions and must not shadow canonical procedures (raw routes have precedence).
- Collect file metadata/content and catalog/diagram data in packages/app with existing filesystem, workflow service, resolver and rendering facilities. Keep config secret detection/redaction at the existing server boundary; preserve exact response shapes including no-context and invalid workflow entries.
- Migrate ConfigView and WorkflowsView to api from rpc-client, preserving the existing effects, rendering and error paths.
- Use existing health, Settings redaction, contract parity and heavy Settings E2E coverage. Add a focused test exercising canonical and alias HTTP requests and typed contract inclusion. Update board-settings-tabview and workflows-reading-surface owning docs with the delivered contract. No new design satellite because both existing satellites own the surfaces.

### Plan

- [x] Inspect current contracts, registration order, aliases, settings handlers and existing regression coverage.
- [x] Add route/contract regression coverage before implementation.
- [x] Extract shared app readers, bind canonical typed procedures, keep thin alias handlers and migrate Board call sites.
- [x] Update owning design docs and generated OpenAPI; run focused API/client/browser tests and the required feature gate.

### Solution

| Site | Change |
| --- | --- |
| `packages/contracts/src/settings.ts` and `packages/contracts/src/fleet.ts` | Compose the existing config/workflow procedures under Settings, retaining exact paths and output schemas. |
| `packages/app/src/settings/effective-config.ts` and `packages/app/src/services/workflow-service.ts` and `packages/app/src/index.ts` | Move config metadata and workflow listing/diagram reads out of the transport; preserve filesystem, context and degradation behavior. |
| `apps/server/src/modules/settings/index.ts` | Bind both canonical reads via implement(contract); retain config redaction in the shared server reader. |
| `apps/server/src/modules/health/index.ts` | Remove canonical raw route registrations and keep only the two legacy aliases backed by the same readers. |
| `apps/web/src/modules/settings/ConfigView.tsx` and `apps/web/src/modules/settings/WorkflowsView.tsx` | Switch raw JSON fetching to api.settings.configs/workflows with the shared OpenAPILink client. |
| `apps/server/tests/openapi.test.ts`, `apps/server/tests/modules/health.test.ts`, `apps/server/tests/modules/settings/redact.test.ts` | Prove canonical route OpenAPI inclusion, seeded/empty alias parity, retained degraded reads and real config secret redaction. |
| `apps/web/tests/settings-tabs.heavy.test.ts` | Seed a workflow and verify its typed browser load, diagram and canonical/alias responses in the real Board. |
| `docs/design/board-settings-tabview.md`, `docs/design/workflows-reading-surface.md`, `docs/04_DESIGN.md` | Update the existing surface contracts. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/health.test.ts tests/modules/settings/redact.test.ts tests/openapi.test.ts (PASS) |
| R2 | MET | cd apps/web && bun run typecheck (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings-tabs.heavy.test.ts (PASS) |
| R3 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/health.test.ts tests/modules/settings/redact.test.ts tests/openapi.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings-tabs.heavy.test.ts (PASS) |
| R4 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/health.test.ts tests/modules/settings/redact.test.ts tests/openapi.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings-tabs.heavy.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/health.test.ts tests/modules/settings/redact.test.ts tests/openapi.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun run typecheck (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings-tabs.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/health.test.ts tests/modules/settings/redact.test.ts tests/openapi.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings-tabs.heavy.test.ts (PASS) |
| AC4 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/health.test.ts tests/modules/settings/redact.test.ts tests/openapi.test.ts (PASS), cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/settings-tabs.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Feature A862 verification on final source tree: PASS, all 13 stages. Full regular suite 15,154 pass, 0 fail; repo-wide 64 pass; heavy suite 184 pass, 1 skip, 0 fail. Coverage certification and post-test rules passed. The first full run found three missing export doc comments; those were added and the complete gate rerun.
Receipt: `.spur/memory/evidence/run_05b2577d-9207-417f-a8f4-3fc46a584f62-feature-verification.json`.
Real Settings browser artifact: `.spur/run/1630-build/settings-tabs.json` and `settings-workflows.png`; canonical and alias config/workflow GETs returned 200 with matching payloads; no console errors, failed requests or seeded credential leaks.

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/web/src/modules/settings/ConfigView.tsx`, `WorkflowsView.tsx` | HTTP failures now use the shared OpenAPILink error message; loading, retry and error rendering remain in the view. | Consistent with the other typed Settings tabs. |

Functional traceability: both canonical Settings reads are in the composed contract and bound by implement(contract); raw canonical mounts have been removed. Existing aliases call the same redacted config reader and workflow collector, with real HTTP parity for seeded and context-free cases. Workflow error and MCP exposure regression cases pass. The real Browser Settings test renders the seeded workflow and diagram, verifies both aliases, and reports no leaks, failed requests or console errors. All changed-scope lint, typechecks, pre-rules and three workspace related-test commands PASS. No P1–P3 findings. Full feature verification remains the feature-level gate.

### References

- Feature: A862

### History

- 2026-12-21T18:45:12.641Z backlog → todo (system)
- 2026-12-21T18:48:32.475Z todo → wip (system)
- 2026-12-21T18:50:55.363Z wip → testing (system)
- 2026-12-21T18:50:57.443Z testing → done (system)

