---
schema_version: 1
name: "Settings feedback: restore syntax-highlighted Config and refine General, Decisions, Agents"
status: todo
template: feature-impl
created_at: 2026-12-19T07:41:03.561Z
updated_at: "2026-12-19T07:42:12.672Z"
feature_id: A86

ac_altitude: task-local
---

## 1630. Settings feedback: restore syntax-highlighted Config and refine General, Decisions, Agents

### Background

Captured from the creation title: "Settings feedback: restore syntax-highlighted Config and refine General, Decisions, Agents".

### Requirements

- [ ] R1. Reorder tabs General, Config, Status, Decisions, Agents, Workflows; preserve URL ids and keyboard navigation.
- [ ] R2. Restore Config presentation from @gobing-ai/spur-v0.4.70 GeneralView, preserve current server redaction and YAML syntax highlighting; remove effective values UI.
- [ ] R3. General shows actual gateway and project backend startup times and uptime, effective A2A/MCP enabled/listening state, endpoint and auth mode without credentials.
- [ ] R4. Consolidate resolved global/project paths in General (installation, config, corpus, database, workflow/rule/decision/agent directories); indicate scope, existence; avoid duplicate path inventories.
- [ ] R5. Environment table has Name, Description, Value; hide actual secret values including configured credential env names; show safe auth-variable names.
- [ ] R6. Accessible refresh icon buttons with loading state for General, Status, Decisions and Config.
- [ ] R7. Group decision navigation by Shared and Project, filename in tooltip; polish detail hierarchy for answers, parameters, maker instructions and YAML.
- [ ] R8. Move Agent Fleet immediately after Agent Roles; align fleet rows, controls, empty and unavailable states.
- [ ] R9. Real-browser coverage confirms the corrected tabs, YAML readability, refresh controls and fleet order.

### Acceptance Criteria

- [ ] AC1 — General, Config, Status, Decisions, Agents and Workflows appear in that order; existing routes resolve. (req: R1)
- [ ] AC2 — Both YAML files use the v0.4.70 viewer layout with syntax highlighting and server redaction; effective-values UI is absent. (req: R2)
- [ ] AC3 — Runtime shows measured gateway/backend start time and uptime plus A2A/MCP actual configuration and availability. (req: R3)
- [ ] AC4 — General lists resolved global and project paths with existence and scope, avoiding redundant inventories. (req: R4)
- [ ] AC5 — Environment table has exactly Name, Description and Value; auth-env names are visible and credentials absent. (req: R5)
- [ ] AC6 — Refresh icon buttons have accessible names and loading states. (req: R6)
- [ ] AC7 — Decisions navigation groups layer and uses filename tooltips; detail remains readable and complete. (req: R7)
- [ ] AC8 — Agent Fleet follows Agent Roles and uses aligned cards. (req: R8)
- [ ] AC9 — Repeatable browser artifact exercises the amended UI in both themes. (req: R9)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Preserve tab IDs in `apps/web/src/modules/settings/tabs.tsx`. Use the v0.4.70 `GeneralView.tsx` as the Config baseline with the existing redacted `/project/configs` endpoint and `YamlViewer`.
- Extend the existing `GeneralResponse` and `collectGeneralInfo` with scoped path inventory and runtime facts, sourced from resolved project config and gateway/backend process metadata. Report unavailable timestamps explicitly. The handler supplies actual server context; client renders time elapsed from timestamps.
- Keep the env registry as authority for description and known secrets, resolve configured auth credential names and preserve their reference strings. Redact actual values on the server. Existing safe UI components and Lucide icons provide accessible refresh.
- Group Decision files by layer while retaining selection identity and raw YAML. Reorder existing Fleet section and filter chip alongside aligned cards; retain its current roster service and controls.
- No new dependency or endpoint solely for the view. Keep existing effective-config endpoint and unrelated Workflows unchanged.

### Plan

1. Update browser and registry expectations before changing code.
2. Restore Config and adjust tab registry, route tests and refresh controls.
3. Trace gateway/backend process metadata and effective A2A/MCP config; implement shared runtime and scoped paths source.
4. Fix redaction at the boundary and simplify env table.
5. Improve decision navigation/detail and fleet ordering/layout.
6. Update owning Settings design and run focused workspace tests, browser artifact and task gate.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A86

### History

- 2026-12-19T07:42:12.672Z backlog → todo (system)

