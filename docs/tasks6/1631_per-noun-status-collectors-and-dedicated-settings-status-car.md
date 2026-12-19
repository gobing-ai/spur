---
schema_version: 1
name: Per-noun status collectors and dedicated Settings status cards
status: todo
template: feature-impl
created_at: 2026-12-19T07:41:03.914Z
updated_at: "2026-12-19T07:42:13.003Z"
feature_id: O

---

## 1631. Per-noun status collectors and dedicated Settings status cards

### Background

Captured from the creation title: "Per-noun status collectors and dedicated Settings status cards".

### Requirements

- [ ] R1. Add read-only status verbs for builder, feature, task, workflow, rule, projects and history, with human and JSON output; preserve existing self/agent/decision contracts while refining their reports.
- [ ] R2. One application-level collector per noun, shared by CLI and Board typed API; report scope, actionable readiness, actual counts and state; no CLI subprocess scraping.
- [ ] R3. Status tab renders one dedicated card for every public noun in spur --help (agent, builder, decision, feature, history, projects, rule, self, task, workflow). Each uses noun-specific metrics, relevant links and details; remove standalone installation/config/corpus/schema/dependencies/gateway cards.
- [ ] R4. Self status consolidates runtime/install/dependency/config/schema/gateway health; project and global scope explicit. Decision status retains maker reliability and catalog health, agent status retains fleet readiness.
- [ ] R5. Partial collection preserves available cards, shows unavailable/error states accurately, and refreshes with accessible icon control; never expose secrets.
- [ ] R6. Verify CLI JSON/API parity, human output, command reference parity and real-browser rendering; cover empty corpora and unavailable dependencies.

### Acceptance Criteria

- [ ] AC1 — R1 — Every public noun provides read-only status
- [ ] AC2 — R2 — Board and CLI share noun status data
- [ ] AC3 — R3 — Partial readiness stays truthful
- [ ] AC4 — R4 — Status contracts are verified

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Extend the existing app-layer `packages/app/src/settings/noun-status.ts` collector boundary with typed per-noun reports using existing corpus, registry, history, release, workflow and rule readers. No CLI execution from the server.
- Retain `NounStatus` as the lightweight summary envelope and extend typed detail where necessary; existing CLI JSON contracts remain compatible. Add noun-local status registrations using shared CLI options and output conventions, and update facade reference inventory.
- Status cards use noun-specific sections and formatting over shared report data. Self folds installation/config/corpus/schema/dependencies/gateway into its own card. Preserve independent deadlines and partial responses.
- User explicitly authorizes the seven new status verbs. Do not add MCP as a top-level noun; its runtime state belongs in General and Self.

### Plan

1. Inventory existing noun read services and JSON contracts; define per-noun reports and focused parity fixtures before implementation.
2. Implement bounded app readers and CLI registrations for seven missing verbs; refine three existing readers.
3. Extend the typed Settings status response and server handler to call the same app services.
4. Replace the uniform web cards with ten dedicated views, preserving attention filter and inspect affordance.
5. Update noun references, design and contract inventory; verify CLI/API parity and browser evidence.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: O

### History

- 2026-12-19T07:42:13.003Z backlog → todo (system)

