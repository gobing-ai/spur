---
schema_version: 1
name: Remove the Integrations module and prove the new locations
status: todo
template: feature-impl
created_at: 2026-12-23T06:42:54.781Z
updated_at: "2026-12-23T06:43:37.288Z"
feature_id: A89
priority: P2
tags:
  - web
  - docs
  - e2e
estimate_hours: 5

dependencies: ["1697", "1698", "1699"]
---

## 1700. Remove the Integrations module and prove the new locations

### Background

With every unique view rehomed, the Integrations module can go. This task deletes it, keeps old links working, and proves the result on the integrated tree.

Implements: R1, R2, R11, and the integrated proof for R1–R10, R12 and R13. Design: `docs/design/integrations-module-retirement.md` §3.3, §4. Starts after the other three A89 tasks.

Rubric: E5 D1 L2 C1 R1 = 10 → separate task: removal must follow all moves.

### Requirements

- [ ] R1. Delete `apps/web/src/modules/integrations/`, its tests and its `ModuleIcon` entry. Delete helpers with no caller, including the web client-config renderer.
- [ ] R2. `RETIRED_ROUTES` sends `?tab=mcp` and `?tab=a2a` to the matching Observability tab, keeping `a2a.*` filters, and every other Integrations URL to Settings › General.
- [ ] R3. Links written by the product point to the new locations directly.
- [ ] R4. Replace `integrations-browser.heavy.test.ts` with `protocol-surfaces-browser.heavy.test.ts`, covering the acceptance table in the design, and update `config/test-lanes.json`.
- [ ] R5. Design documents describe the new locations: `integrations-module.md` keeps the protocol and status contract and drops the module view; the index, `dsh-agent-integration.md` and `operation-trace.md` are corrected; the retirement satellite is marked implemented.

### Acceptance Criteria

- [ ] AC1 — Board navigation no longer offers an Integrations module (req: R1)
- [ ] AC2 — Old Integrations links open the matching new location (req: R2; R3)
- [ ] AC3 — Design documents describe the new locations (req: R1; R5)
- [ ] AC4 — A failed read affects only its own section (req: R4)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A89

### History
