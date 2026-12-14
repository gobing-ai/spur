---
schema_version: 1
name: Simplify Integrations tabs and prove coder-to-reviewer fleet execution
status: done
template: standard
created_at: 2026-12-13T20:32:54.685Z
updated_at: "2026-12-14T05:42:27.853Z"

done_forced: "false"
done_reason: unforced close
feature_id: A82
---

## 1574. Simplify Integrations tabs and prove coder-to-reviewer fleet execution

### Background

Captured from the creation title: "Simplify Integrations tabs and prove coder-to-reviewer fleet execution".

### Requirements

- [x] R1. Summary keeps surface health and warnings visible and moves detailed usage and gateway counters behind an accessible icon-triggered detail panel.
- [x] R2. MCP keeps the tool catalog and actionable warnings visible, moves setup snippets and secondary diagnostics into an accessible detail panel, and matches the Projects Database table styling.
- [x] R3. A2A keeps its cooperation sequence and inbound warnings visible and replaces the Configuration disclosure with the same detail-panel interaction.
- [x] R4. Verify the three tabs in the existing browser E2E, including opening, dismissal, and preservation of copy and inspection actions.

### Acceptance Criteria

- [x] AC1 — Summary shows status and opens usage details on demand
- [x] AC2 — MCP shows the Database-style catalog and exposes setup and diagnostics on demand
- [x] AC3 — A2A shows the sequence and opens configuration on demand
- [x] AC4 — Browser proof covers disclosure, dismissal, and retained actions

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Reuse the Tasks detail overlay's right-side placement and Board tokens in one accessible panel shared by Summary, MCP, and A2A. Keep the Summary status and warnings, MCP tool catalog and warnings, and A2A cooperation sequence visible. Move each tab's secondary diagnostics into its panel and keep MCP and A2A setup/inspection actions intact. Match the Database table's scroll container, sticky header, typography, and row treatment. Update the existing Integrations browser proof and affected rendering assertions.

This is a fleet pilot. Edit only Integrations UI, its existing tests and browser proof, and the task's authorized evidence sections via Spur. Preserve the pre-existing bun.lock change and exclude it from commits. Do not change dependencies, config, or workflows. The coordinating session owns repository integration and commits.

### Plan

- [ ] Reuse the Tasks detail presentation and the Projects Database table conventions.
- [ ] Update the Integrations browser proof and run the required checks.

### Solution

The Summary, MCP and A2A tabs use the same icon-triggered native side panel with the Tasks panel's placement and Board tokens. Summary keeps health visible, MCP keeps the searchable database-style tool catalog plus actionable exposure findings, and A2A keeps the cooperation sequence and listener warning. The browser proof covers showing details, Escape and focus restoration, command copying, and Agent Card inspection.

The configured fleet coder was refused before editing in run 4cb8e808-401c-40ae-8bb7-81666a7ef1d9 because processSpawn was unattested. The coordinating session implemented the UI. A separate real reviewer turn and the deterministic two-member handoff are recorded in docs/reports/2026-12-13-fleet-orchestration-readiness.md.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/web/src/modules/integrations/SummaryTab.tsx:202` Summary details panel; `apps/web/tests/modules/integrations-browser.heavy.test.ts:80-102` open, Escape and focus restore passed this run |
| R2 | MET | `apps/web/src/modules/integrations/McpTab.tsx:117` MCP details panel; `apps/web/tests/modules/integrations-browser.heavy.test.ts:139` sticky header; `apps/web/tests/modules/integrations-browser.heavy.test.ts:152` command copy |
| R3 | MET | `apps/web/src/modules/integrations/A2aConfigDrawer.tsx:163` A2A configuration panel; `apps/web/tests/modules/integrations-browser.heavy.test.ts:193` live Agent Card JSON |
| R4 | MET | `apps/web/src/modules/integrations/IntegrationDetails.tsx:34-45` shared modal dialog; `apps/web/tests/modules/integrations-browser.heavy.test.ts:164-169` close button focus restore — E2E exited 0 this run |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/web/tests/modules/integrations-browser.heavy.test.ts:80` — passed this run |
| AC2 | MET | test | `apps/web/tests/modules/integrations-browser.heavy.test.ts:139` and `apps/web/tests/modules/integrations-browser.heavy.test.ts:143` — passed this run |
| AC3 | MET | test | `apps/web/tests/modules/integrations-browser.heavy.test.ts:193` — passed this run |
| AC4 | MET | test | `apps/web/tests/modules/integrations-browser.heavy.test.ts:99` and `apps/web/tests/modules/integrations-browser.heavy.test.ts:168` — passed this run |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Findings

| Priority | Dimension | Location | Finding |
| --- | --- | --- | --- |
| P4 | Accessibility | apps/web/src/modules/integrations/IntegrationDetails.tsx:30 | The live P1 reviewer identified a redundant backdrop action in the accessibility tree and flat heading levels. The backdrop is excluded from assistive navigation and panel headings now nest under the dialog title. |
| P4 | Verification | apps/web/tests/modules/integrations-browser.heavy.test.ts:163 | The final browser proof checks the MCP close button and A2A backdrop focus return in addition to Summary Escape dismissal, copy and card inspection. |

Live review workflow integrations-cooperation-1574-verified completed with separate Pi and Antigravity executor profiles. The final Board and protocol receipt is .spur/run/integrations-proof/integrations-e2e-receipt.json.

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-13T20:33:09.768Z backlog → todo (system)
- 2026-12-13T20:44:37.769Z todo → wip (system)
- 2026-12-13T20:45:16.467Z wip → testing (system)
- 2026-12-13T20:47:12.002Z testing → done (system)

