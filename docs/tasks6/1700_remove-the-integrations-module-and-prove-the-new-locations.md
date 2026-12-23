---
schema_version: 1
name: Remove the Integrations module and prove the new locations
status: done
template: feature-impl
created_at: 2026-12-23T06:42:54.781Z
updated_at: "2026-12-23T07:40:52.824Z"
feature_id: A89
priority: P2
tags:
  - web
  - docs
  - e2e
estimate_hours: 5

dependencies: ["1697", "1698", "1699"]
done_forced: "false"
done_reason: unforced close
---

## 1700. Remove the Integrations module and prove the new locations

### Background

With every unique view rehomed, the Integrations module can go. This task deletes it, keeps old links working, and proves the result on the integrated tree.

Implements: R1, R2, R11, and the integrated proof for R1–R10, R12 and R13. Design: `docs/design/integrations-module-retirement.md` §3.3, §4. Starts after the other three A89 tasks.

Rubric: E5 D1 L2 C1 R1 = 10 → separate task: removal must follow all moves.

### Requirements

- [x] R1. Delete `apps/web/src/modules/integrations/`, its tests and its `ModuleIcon` entry. Delete helpers with no caller, including the web client-config renderer.
- [x] R2. `RETIRED_ROUTES` sends `?tab=mcp` and `?tab=a2a` to the matching Observability tab, keeping `a2a.*` filters, and every other Integrations URL to Settings › General.
- [x] R3. Links written by the product point to the new locations directly.
- [x] R4. Replace `integrations-browser.heavy.test.ts` with `protocol-surfaces-browser.heavy.test.ts`, covering the acceptance table in the design, and update `config/test-lanes.json`.
- [x] R5. Design documents describe the new locations: `integrations-module.md` keeps the protocol and status contract and drops the module view; the index, `dsh-agent-integration.md` and `operation-trace.md` are corrected; the retirement satellite is marked implemented.

### Acceptance Criteria

- [x] AC1 — Board navigation no longer offers an Integrations module (req: R1)
- [x] AC2 — Old Integrations links open the matching new location (req: R2; R3)
- [x] AC3 — Design documents describe the new locations (req: R1; R5)
- [x] AC4 — A failed read affects only its own section (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen:** a redirect target may be a function of the query string; the route element reads `useLocation().search`. Existing string targets are unchanged.

**Rejected:** a stub module that redirects (it would stay in navigation).

**Integrated proof** (AC: feature R1–R10, R12, R13)

- Command: `(cd apps/web && bun test tests/modules/protocol-surfaces-browser.heavy.test.ts)`.
- Fixture: `runIntegrationsE2e` scratch project under a temporary directory with a temporary registry, a real `spur self serve`, a served gateway page, and a real browser.
- Observations: the table in the design satellite, § Acceptance proof.
- Evidence: JSON receipt and light and dark screenshots in `.spur/run/integrations-proof/`.

**Invariants:** server `integrations` procedures, contracts and the CLI are untouched; other modules keep their order.

### Plan

1. Write failing route tests for bare, `summary`, `mcp`, `a2a` with filters, and an unknown tab.
2. Add the query-aware redirect and update `messageLink` and other product links.
3. Delete the module, its tests and unused helpers; update `registry`, `module-icon`, `module-kit-adoption`, `board-maturity-browser`, `operation-trace` and `a2a-sequence` tests.
4. Write the integrated browser proof and update `config/test-lanes.json`; the bundled copy is generated.
5. Update the design documents.
6. Search for leftover references: `rg 'modules/integrations|board/integrations' apps/web scripts docs/design`.
7. Run the integrated proof on the landed tree, then `bun run spur-check`.

### Solution

| Location | Change |
|---|---|
| `apps/web/src/router.tsx:19` | Query-aware retirement redirects preserving repeated `a2a.*` filters. |
| `apps/web/scripts/host-inventory.ts:27` | Reserve the retired module identity. |
| `apps/web/src/lib/integration-helpers.ts:112` | Direct Observability message links and removal of unused helpers and client-config renderer. |
| `apps/web/src/modules/integrations/` | Removed the module, icon entry and obsolete tests. |
| `apps/web/tests/modules/observability/a2a-sequence.test.tsx:1` | Preserved sequence regression tests at their new location. |
| `apps/web/tests/modules/observability/protocol-activity.test.tsx:54` | Preserved diagnostics sorting, activity and trace-link tests. |
| `apps/web/tests/modules/settings/a2a-members.test.tsx:47` | Preserved card inspection, credential and receipt tests. |
| `apps/web/tests/modules/protocol-surfaces-browser.heavy.test.ts:12` | Integrated acceptance proof, HTTP 500 isolation, gateway dialog, receipt and screenshots. |
| `scripts/commands/integrations-e2e.ts:139` | Added outbound-member and called-tool fixture evidence. |
| `config/test-lanes.json:907` | Registered the replacement heavy test. |
| `docs/design/integrations-module.md:168` | Updated protocol ownership and dependent design documents. |
| `docs/design/integrations-module-retirement.md:4` | Marked the design implemented. |



Integrated browser proof verified against real served fixture. Fault proxy strips decompressed response headers; command validated against real project status URL with standalone state.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R4 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| R5 | MET | docs/design/integrations-module-retirement.md:4 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
| AC3 | MET | command | bun run test-pre-check (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/lib/integration-helpers.test.ts tests/modules/board-maturity-browser.heavy.test.ts tests/modules/module-kit-adoption.test.ts tests/modules/observability/a2a-sequence-model.test.ts tests/modules/observability/a2a-sequence.test.tsx tests/modules/observability/a2a-tab.test.tsx tests/modules/observability/events-history.test.ts tests/modules/observability/protocol-activity.test.tsx tests/modules/protocol-surfaces-browser.heavy.test.ts tests/modules/registry.test.ts tests/modules/retired-routes.test.ts tests/modules/settings/a2a-members.test.tsx tests/operation-trace-browser.heavy.test.ts tests/operation-trace.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: A89

### History

- 2026-12-23T07:37:53.725Z todo → wip (system)
- 2026-12-23T07:40:51.603Z wip → testing (system)
- 2026-12-23T07:40:52.816Z testing → done (system)

