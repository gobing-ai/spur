---
schema_version: 1
name: "Settings Decisions tab: read-only catalog browser with maker reliability"
status: todo
template: feature-impl
created_at: 2026-12-19T01:04:14.096Z
updated_at: "2026-12-19T01:13:12.875Z"
feature_id: A86
priority: P2
tags:
  - board
  - settings

dependencies: ["1624"]
estimate_hours: 5
---

## 1627. Settings Decisions tab: read-only catalog browser with maker reliability

### Background

Implements: R12 — Decisions tab browses the decision catalog read-only; R13 — Decisions tab shows recorded maker reliability for the selected decision.

Design: `docs/design/board-settings-tabview.md`. Visual reference: `docs/prototypes/settings-refactor/index.html` (Workflows tab keeps the production view).

Depends on 1624.

**Refine corrections (2026-12-18)**
- Reliability source → the report is built by `decisionReliability(dao, spec)` (`packages/app/src/decision/decision-reliability.ts:83`), which the CLI calls at `apps/cli/src/commands/decision.ts:410` → reuse that function with the server's `SystemEventDao`; no new query.

### Requirements

- [ ] R1. `packages/app/src/settings/decision-catalog.ts` exports `collectDecisionCatalog(opts)` mapping `resolveDecisionCatalogs` (`packages/app/src/decision/decision-catalog-resolver.ts:125`) to `{ files: CatalogFile[], loadErrors, duplicateIds }`, each file carrying its raw YAML.
- [ ] R2. `settings.decisions` (`GET /project/settings/decisions`) and `settings.decisionReliability` (`GET /project/settings/decisions/{id}/reliability`) endpoints; reliability = `decisionReliability` filtered by decision id, reduced to `{ samples, acceptedRate, fallbackRate, p50Ms }`; no rows or unknown id → `{ samples: 0 }`.
- [ ] R3. DecisionsView replaces the placeholder: list grouped by file with layer badge and text filter; detail shows question, answers (fallback marked), parameters, collapsible maker instructions, Raw YAML dialog (existing `YamlViewer`, `apps/web/src/modules/settings/YamlViewer.tsx:197`), reliability KPIs, and a "View invocations" link to Observability → Decisions.
- [ ] R4. `loadErrors` and `duplicateIds` render as a warning strip above the list.
- Out of scope: editing catalogs; running a decision from Settings.

### Acceptance Criteria

- [ ] AC1 — Decisions tab browses the decision catalog read-only (req: R1; R3; R4)
- [ ] AC2 — Decisions tab shows recorded maker reliability for the selected decision (req: R2; R3)

Test layers: AC1 → `packages/app/tests/settings/decision-catalog.test.ts` over a temp catalog dir; AC2 → `apps/server/tests/modules/settings/decisions.test.ts`; UI → 1628 E2E.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T01:12:52.431Z

- **Closed (operator, 2026-12-18):** Workflows tab keeps the production Mermaid + highlighted-YAML view; Agents unchanged.
- **Closed (operator, design-approval):** `general` id now opens the new General tab; old config view moves to `config`; DESIGN.md append-only exception recorded.
- **Closed (operator, idea-eval):** no new public `status` verbs (follow-up feature O owns them); health-module handler migration is follow-up feature R.

### Design

**Frozen names**: `CatalogFile` / `CatalogDecision` DTOs per design §3.2 in `packages/contracts/src/settings.ts`; `collectDecisionCatalog(opts: DecisionResolveOptions)`.

**WHY**: the resolver already applies layer precedence, so the Board shows the same winner the CLI uses.

**Observability link**: reuse whatever navigation the Observability Decisions tab accepts (DESIGN.md § Product UI — Decisions, line 457; tab registered at `apps/web/src/modules/observability/tabs.ts:67`). If it has no decision-id filter, link to the tab unfiltered and note that in Solution.

**Anti-patterns**: no new reliability query; no catalog writes; do not duplicate the Observability decision-log table.

### Plan

1. Tests first: `packages/app/tests/settings/decision-catalog.test.ts` (fallback answer flagged; broken YAML listed in `loadErrors`; duplicate id listed); `apps/server/tests/modules/settings/decisions.test.ts` (empty ledger → `{ samples: 0 }`, in-memory SQLite).
2. Collector, DTOs, endpoints (through `redactSettingsPayload`).
3. DecisionsView.
4. `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A86

### History
