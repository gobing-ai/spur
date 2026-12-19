---
schema_version: 1
name: "Settings Decisions tab: read-only catalog browser with maker reliability"
status: done
template: feature-impl
created_at: 2026-12-19T01:04:14.096Z
updated_at: "2026-12-19T04:54:02.796Z"
feature_id: A86
priority: P2
tags:
  - board
  - settings

dependencies: ["1624"]
estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1627. Settings Decisions tab: read-only catalog browser with maker reliability

### Background

Implements: R12 — Decisions tab browses the decision catalog read-only; R13 — Decisions tab shows recorded maker reliability for the selected decision.

Design: `docs/design/board-settings-tabview.md`. Visual reference: `docs/prototypes/settings-refactor/index.html` (Workflows tab keeps the production view).

Depends on 1624.

**Refine corrections (2026-12-18)**
- Reliability source → the report is built by `decisionReliability(dao, spec)` (`packages/app/src/decision/decision-reliability.ts:83`), which the CLI calls at `apps/cli/src/commands/decision.ts:410` → reuse that function with the server's `SystemEventDao`; no new query.

### Requirements

- [x] R1. `packages/app/src/settings/decision-catalog.ts` exports `collectDecisionCatalog(opts)` mapping `resolveDecisionCatalogs` (`packages/app/src/decision/decision-catalog-resolver.ts:125`) to `{ files: CatalogFile[], loadErrors, duplicateIds }`, each file carrying its raw YAML.
- [x] R2. `settings.decisions` (`GET /project/settings/decisions`) and `settings.decisionReliability` (`GET /project/settings/decisions/{id}/reliability`) endpoints; reliability = `decisionReliability` filtered by decision id, reduced to `{ samples, acceptedRate, fallbackRate, p50Ms }`; no rows or unknown id → `{ samples: 0 }`.
- [x] R3. DecisionsView replaces the placeholder: list grouped by file with layer badge and text filter; detail shows question, answers (fallback marked), parameters, collapsible maker instructions, Raw YAML dialog (existing `YamlViewer`, `apps/web/src/modules/settings/YamlViewer.tsx:197`), reliability KPIs, and a "View invocations" link to Observability → Decisions.
- [x] R4. `loadErrors` and `duplicateIds` render as a warning strip above the list.
- Out of scope: editing catalogs; running a decision from Settings.

### Acceptance Criteria

- [x] AC1 — Decisions tab browses the decision catalog read-only (req: R1; R3; R4)
- [x] AC2 — Decisions tab shows recorded maker reliability for the selected decision (req: R2; R3)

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

| Change site | What/why |
| --- | --- |
| `packages/contracts/src/settings.ts:146` | Catalog decision/file DTOs, `decisionsResponseSchema`, reliability schema; `settings.decisions` procedure (`:184`) and `settings.decisionReliability` (`:192`) |
| `packages/app/src/settings/decision-catalog.ts:62` | `collectDecisionCatalog(opts)` maps resolver winners with raw YAML, load errors and duplicate ids |
| `packages/app/src/settings/decision-catalog.ts:103` | `reduceDecisionReliability(report, id)` → `{ samples, acceptedRate, fallbackRate, p50Ms }` or `{ samples: 0 }` |
| `apps/server/src/modules/settings/index.ts:83` | `decisions` handler (redacted) and `decisionReliability` handler (`:93`) reusing `decisionReliability(dao, spec)` |
| `apps/web/src/modules/settings/DecisionsView.tsx:60` | Decisions tab: grouped list, layer badges, filter, warning strip (:133), detail, Raw YAML dialog (:280), reliability KPIs (:41), Observability link |
| `apps/web/src/modules/settings/tabs.tsx:24` | `decisions` registers DecisionsView |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-catalog-resolver.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/decision-catalog.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts tests/settings/noun-status.test.ts (PASS) |
| R2 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/decisions.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/router.test.ts (PASS) |
| R3 | MET | apps/web/src/modules/settings/DecisionsView.tsx:60, apps/web/src/modules/settings/DecisionsView.tsx:280, apps/web/src/modules/settings/tabs.tsx:24, `apps/web/tests/modules/settings/decisions-view.test.tsx:43` (View invocations deep-links ?decision=<id>), `apps/web/tests/modules/observability/decisions-url-seed.test.ts:22`, `apps/web/src/modules/observability/DecisionsTab.tsx:69` (fix 856d44124b) |
| R4 | MET | apps/web/src/modules/settings/DecisionsView.tsx:133 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-catalog-resolver.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/decision-catalog.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/decisions.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/router.test.ts (PASS); `apps/web/tests/modules/settings/decisions-view.test.tsx:43` |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-catalog-resolver.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/settings/decision-catalog.test.ts tests/settings/effective-config.test.ts tests/settings/general-info.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/decisions.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/router.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/web/src/modules/settings/DecisionsView.tsx:265` | View invocations links to `/board/observability?tab=decisions` unfiltered because the Observability Decisions tab keeps its decision-id filter in local state, not a query param | Documented in Solution; a query-param prefill is an observability follow-up |
| P4 | `apps/web/src/modules/settings/DecisionsView.tsx:60` | UI interactions (filter, raw YAML, reliability KPIs) covered by the 1628 browser E2E rather than a component unit test | Keep 1628 E2E as the view proof |

No P1–P3 findings. Verdict PASS; typed cert `.spur/run/dbed7352-1d57-45e4-99e9-43ef18956e78-review-cert.json`.

### References

- Feature: A86

### History

- 2026-12-19T03:05:25.397Z todo → wip (system)
- 2026-12-19T03:05:58.217Z wip → testing (system)
- 2026-12-19T03:05:59.301Z testing → done (system)

