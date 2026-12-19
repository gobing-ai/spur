---
schema_version: 1
name: Settings Status tab over a shared NounStatus envelope
status: todo
template: feature-impl
created_at: 2026-12-19T01:04:14.096Z
updated_at: "2026-12-19T01:13:10.385Z"
feature_id: A86
priority: P1
tags:
  - board
  - settings

dependencies: ["1624"]
estimate_hours: 6
---

## 1626. Settings Status tab over a shared NounStatus envelope

### Background

Implements: R9 — Status tab shows one card per readiness source in a shared envelope; R10 — Status cards can be filtered, inspected and followed to their page; R11 — Status covers only nouns that already own a status reader.

Design: `docs/design/board-settings-tabview.md`. Visual reference: `docs/prototypes/settings-refactor/index.html` (Workflows tab keeps the production view).

Depends on 1624 (contract + module) and reuses 1625's `redactSettingsPayload`; when both are pending run after 1625 (shared files: `packages/contracts/src/settings.ts`, the settings server module).

**Refine corrections (2026-12-18)**
- Agent card source → `spur agent status` lists specs via `FleetService.listAgentSpecs` (`apps/cli/src/commands/agent/status.ts:24`) and the server already serves the fleet snapshot (`apps/server/src/modules/health/index.ts:105`) → the mapper consumes the `FleetService` result, never a CLI call.
- CLI parity location → `self status` writes `toEnvelopeJson(status)` (`apps/cli/src/commands/self/status.ts:65`); decision status builds `readDecisionStatusReadiness` at `apps/cli/src/commands/decision.ts:455` → additive keys attach at those points and in agent status's JSON branch.

### Requirements

- [ ] R1. `nounStatusSchema` (schemaVersion 1, fields per design §3.2) and `statusResponseSchema = { cards, generatedAt, partial }` in `packages/contracts/src/settings.ts`.
- [ ] R2. `packages/app/src/settings/noun-status.ts` exports pure mappers `selfSectionToNounStatus(id, section)`, `agentSpecsToNounStatus(specs)`, `decisionReadinessToNounStatus(readiness)` and `collectNounStatuses(ctx, { deadlineMs = 5000 })`.
- [ ] R3. Cards: one per self section from `collectSelfStatus` (`packages/app/src/services/self-status.ts:356`), except `agents` and `decisions`, which are replaced by the agent and decision cards. A source that misses the deadline yields its card with `state: 'unavailable'` and the response sets `partial: true`; no card is dropped.
- [ ] R4. `settings.status` endpoint (`GET /project/settings/status`), output passed through `redactSettingsPayload`.
- [ ] R5. CLI additive JSON keys: `spur self status --json` → `nounStatuses: NounStatus[]`; `spur agent status --json` and `spur decision status --json` → `nounStatus: NounStatus`. Existing keys and text output unchanged.
- [ ] R6. StatusView replaces the placeholder: summary chips per state; All / Needs attention toggle (attention = degraded|missing|error); card grid with state badge, metrics, remedy with copy, JSON inspect dialog with copy, deep link when `link` is set. The Settings tab strip shows the attention count on Status.
- [ ] R7. No new commander command is registered (asserted over the CLI command tree).
- Out of scope: status cards for task/feature/workflow/rule/history/projects/mcp/builder beyond existing self sections (follow-up O).

### Acceptance Criteria

- [ ] AC1 — Status tab shows one card per readiness source in a shared envelope (req: R1; R2; R3; R4; R5)
- [ ] AC2 — Status cards can be filtered, inspected and followed to their page (req: R6)
- [ ] AC3 — Status covers only nouns that already own a status reader (req: R3; R7)

Test layers: AC1 → `packages/app/tests/settings/noun-status.test.ts` plus CLI JSON tests (real mappers, collector not mocked); AC3 → CLI command-tree test; AC2 → 1628 E2E.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T01:12:47.781Z

- **Closed (operator, 2026-12-18):** Workflows tab keeps the production Mermaid + highlighted-YAML view; Agents unchanged.
- **Closed (operator, design-approval):** `general` id now opens the new General tab; old config view moves to `config`; DESIGN.md append-only exception recorded.
- **Closed (operator, idea-eval):** no new public `status` verbs (follow-up feature O owns them); health-module handler migration is follow-up feature R.

### Design

**Frozen names**: as R1/R2. Link map constant `NOUN_STATUS_LINKS = { agent: '/board/settings/agents', decision: '/board/settings/decisions', 'self.workflows': '/board/settings/workflows', 'self.projects': '/board/projects' }`.

**Mapping rules**
- Self section `{ state, scope, source, message, data }` → `{ noun: 'self.<id>', title, command: 'spur self status --json', scope, state, summary: message, metrics: up to 4 scalar fields of data, remedy: section remedy if present, source }`.
- Agent: spec count and live/idle counts; ready if at least one spec, missing if none.
- Decision: from `DecisionStatusReadiness` (`packages/app/src/decision/decision-status-readiness.ts:85`): catalogs, decisions, makers ready; state from readiness.
- `durationMs` measured per source.

**Deadline**: each source raced against one shared deadline timer; a timed-out source maps to an `unavailable` card with summary `timed out after 5s`.

**Parity invariant**: CLI and server call the same mapper on the same reader output; a test feeds one fixture through both paths and compares deep-equal.

**Anti-patterns**: no CLI spawn or text scraping (`docs/design/concrete-spur-self.md:33`); no new `status` verbs (`docs/design/concrete-spur-self.md:23`); no streaming.

**Handoff**: 1628 asserts the attention filter and JSON dialog in a real browser.

### Plan

1. Tests first:
   - `packages/app/tests/settings/noun-status.test.ts`: never-resolving source → `unavailable` card + `partial: true` within the deadline; mappers produce schema-valid envelopes.
   - Extend the self status CLI test: `--json` carries `nounStatuses` equal to `collectNounStatuses` output for the same fixture; existing keys unchanged.
   - Agent and decision status CLI tests: `nounStatus` present and schema-valid.
   - CLI command-tree test: no new `status` subcommands.
2. Schema, mappers, collector.
3. Endpoint.
4. CLI additive keys.
5. StatusView + tab badge.
6. `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A86

### History
