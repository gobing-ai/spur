---
schema_version: 1
name: Inspect managed work and approval state in the fleet UI
status: todo
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-29T22:09:44.407Z"
feature_id: G95
priority: P1
complexity: complex

dependencies: ["1751", "1752", "1753", "1754"]
estimate_hours: 12
---

## 1755. Inspect managed work and approval state in the fleet UI

### Background

SP-FLEET-008 · Feature G95 R12. Use the repository UI design and accessible status labels. Read from the same authorized assignment view as MCP. See DESIGN.md:3 and docs/design/universal-agent-fleet.md:89.

**Refine corrections (2026-12-29)**

- The UI guide alone cannot prove visibility → apps/server/src/modules/health/index.ts:105 serves the snapshot and useProjectContext.tsx:224 consumes it → verify the server response and browser together.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Inspect linked work from the operator view. When an operator filters by parent, deployment and state and navigates the result using the keyboard, the view exposes authorized evidence, approval state and observation age while preserving project metrics and hiding unauthorized data.

Scope boundary. Expose only authorized links and existing actions. Exclude new admin powers, provider controls and changes to corpus metrics.

### Acceptance Criteria

- [ ] AC1 — Inspect linked work from the operator view (req: R1)
  Given a project with a blocked child, a failed attempt and a hidden member
  When an operator filters by parent, deployment and state and navigates the result using the keyboard
  Then the view exposes authorized evidence, approval state and observation age while preserving project metrics and hiding unauthorized data
  Verify in apps/web/tests/managed-fleet.heavy.test.ts (new browser suite).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:09:42.761Z

Closed for G95 under ADR-167. Expose only authorized links and existing actions. Exclude new admin powers, provider controls and changes to corpus metrics.

### Design

Pending premises. Before implementation recheck 1751 exposes scoped task reads, 1752 returns wait and cancellation detail, 1753 reauthorizes references and 1754 persists selection reasons and observation age.

Use packages/contracts/src/fleet.ts for transport DTOs. Keep GET /api/project/fleet compatible. Scope roster and counts on the server. Load linked work through the same authorized assignment projection as bot_inbox_list and bot_task_get, using typed oRPC fleet.assignments with project, type, parent, provider, member, state and cursor filters. Apply visibility before filtering, counts and pagination. Reject unauthorized direct links and clear stale data on project or principal changes. Return no credentials, hidden IDs or private storage paths.

In apps/web/src/modules/projects/FleetRoster.tsx and task-kanban/TaskDetail.tsx link assignments to thread, parent, deployment, attempts, authorized evidence and optional WBS. Show approval, pending cancellation, unknown usage, last observation, age and failure reason as text. Follow DESIGN.md for tokens, labeled controls, visible focus, Escape and focus restoration. Reauthorize actions on use. Keep operational rows outside WBS totals. This final slice owns the assembled G95 fixture proof.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1 — Pending premises. Before implementation recheck 1751 exposes scoped task reads, 1752 returns wait and cancellation detail, 1753 reauthorizes references and 1754 persists selection reasons and observation age. Confirm locked dependencies and generated schemas are current.
- [ ] R1 — Reproduce the missing behavior first in apps/web/tests/managed-fleet.heavy.test.ts (new browser suite). Reuse the Chromium setup from apps/web/tests/a2a-sequence.heavy.test.ts with a real temporary server instead of its stub API. Exercise narrow and wide layouts, keyboard-only filtering, hidden deep links and revocation. Compare response bodies, accessible labels, status counts and WBS receipts.
- [ ] R1 — Extend the existing operator views and authorized read models. Use project design tokens, visible focus and accessible status labels. Keep WBS metrics independent. Follow the Design above.
- [ ] After integration, verify G95 R12. Launch the integrated server and UI with a scoped operator and a hidden project. In a real browser filter by parent, deployment and state using the keyboard.
- [ ] Save browser trace and redacted responses showing the blocked child, failed attempt and evidence without exposing hidden work. Repeat the integrated MCP to A2A proof before certification. Attach a sanitized transcript and actual observations to 1755.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

